#!/usr/bin/env node

// Восстанавливает историю боёв из архива турниров ESPN.
//
// Зачем: ufc.com отдаёт с сервера 403 (Cloudflare блокирует дата-центры), и
// прежний скрейп профилей больше не работает. У ESPN scoreboard есть архив по
// датам, и в нём исход помечен флагом winner отдельно для каждого участника —
// именно той структуры не хватало парсеру ufc.com, из-за чего бойцам
// приписывались чужие победы.
//
// Добавляем недостающие бои и раскрываем неопределённые исходы. Расхождения
// с известным исходом (включая пересмотренные результаты) оставляем на сверку.
//
// По умолчанию dry-run, запись только с --apply.

const { PrismaClient } = require("@prisma/client");

const { transliterateName } = require("./fighter-import-utils");
const { getEspnCompetitorId, isNamedCompetitor } = require("./espn-roster-utils");
const { classifyWinnerlessResult } = require("./espn-winnerless-result");

const prisma = new PrismaClient();

const SCOREBOARD_URL = "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard";
const DAY_MS = 24 * 60 * 60 * 1000;
// Старая полночь по Москве попадает на предыдущие сутки UTC, а бой
// в США часто идёт уже на следующие сутки UTC. Сверяем также соперника.
const PROFILE_DAY_WINDOW = 2;

function parseArgValue(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index !== -1 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function normalizeName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    // NFD раскладывает только диакритику. Польская «ł», скандинавская «ø» и
    // прочие — самостоятельные буквы, и без этой замены «Syguła» и «Sygula»
    // остаются разными строками.
    .replace(/ł/gi, "l")
    .replace(/ø/gi, "o")
    .replace(/đ/gi, "d")
    .replace(/ß/g, "ss")
    .replace(/æ/gi, "ae")
    .replace(/œ/gi, "oe")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function nameWords(name) {
  return normalizeName(name).split(" ").filter((word) => word && !["jr", "sr", "ii", "iii", "iv"].includes(word));
}

// Для раскрытия результата по сокращённому имени нужна та же фамилия.
// Одна фамилия допустима только для однозначного соперника в старой строке.
function matchesName(left, right, allowSurname = false) {
  const a = nameWords(left);
  const b = nameWords(right);
  if (!a.length || !b.length) return false;
  if (a.join(" ") === b.join(" ")) return true;
  if (a.at(-1) !== b.at(-1)) return false;
  if (a.length === 1 || b.length === 1) return allowSurname && a.length === 1 && a[0].length > 2;
  if (a.every((word) => b.includes(word)) || b.every((word) => a.includes(word))) return true;
  return Math.min(a[0].length, b[0].length) >= 3 && (a[0].startsWith(b[0]) || b[0].startsWith(a[0]));
}

// Догадка об опечатке пригодна для отчёта, но сама по себе не разрешает запись.
function looksLikeSamePerson(left, right) {
  if (matchesName(left, right, true)) return true;
  const leftWords = nameWords(left);
  const rightWords = nameWords(right);
  if (leftWords.length < 2 || rightWords.length < 2) return false;

  const leftSurname = leftWords[leftWords.length - 1];
  const rightSurname = rightWords[rightWords.length - 1];

  if (leftSurname === rightSurname) return Math.min(leftWords[0].length, rightWords[0].length) >= 5 &&
    editDistance(leftWords[0], rightWords[0]) === 1;
  if (leftWords[0] !== rightWords[0]) return false;

  // Фамилии часто расходятся на букву-две: «Vazquez»/«Vasquez»,
  // «Sadykhov»/«Sadkyhov». Чем короче фамилия, тем легче случайно склеить
  // разных людей, поэтому для четырёхбуквенных допускаем лишь одну замену.
  const shortest = Math.min(leftSurname.length, rightSurname.length);
  if (shortest >= 5) {
    return editDistance(leftSurname, rightSurname) <= 2;
  }
  if (shortest === 4) {
    return editDistance(leftSurname, rightSurname) <= 1;
  }

  return false;
}

function editDistance(left, right) {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }

  return previous[right.length];
}

function formatDateStamp(date) {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;
}

// Помесячные окна: одним запросом на год ESPN отдаёт неполную выборку.
function buildMonthWindows(months) {
  const windows = [];
  const cursor = new Date();
  cursor.setUTCDate(1);

  for (let index = 0; index < months; index += 1) {
    const start = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() - index, 1));
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    windows.push(`${formatDateStamp(start)}-${formatDateStamp(end)}`);
  }

  return windows;
}

// «Unofficial Winner Kotko» — так ESPN пишет KO/TKO.
function parseMethod(competition) {
  for (const detail of competition.details || []) {
    const text = detail.type?.text || "";
    if (/attempt/i.test(text)) continue;
    if (/decision/i.test(text)) return "Решение судей";
    if (/submission/i.test(text)) return "Сабмишен";
    if (/kotko|\bko\b|tko/i.test(text)) return "KO/TKO";
  }

  return null;
}

// null означает неоднозначное соответствие. Повтор одного и того же значения
// (боец выходил несколько раз за период) неоднозначности не создаёт.
function rememberUnique(map, key, value) {
  if (!map.has(key)) map.set(key, value);
  else if (map.get(key) !== value) map.set(key, null);
}

function createHistoryMatcher(fighters, participants) {
  const byEspnId = new Map();
  const byName = new Map();
  const sourceIdByName = new Map();
  const candidateBySourceId = new Map();
  for (const fighter of fighters) {
    if (fighter.espnId) rememberUnique(byEspnId, String(fighter.espnId), fighter);
    const key = normalizeName(fighter.name);
    if (key && isNamedCompetitor(fighter.name)) rememberUnique(byName, key, fighter);
  }

  // Проверяем весь период до первой вставки. У двух Bruno Silva разные ID,
  // а в части боёв ID нет. Одно имя ESPN также может записывать по-разному.
  for (const { espnId, name } of participants) {
    const key = normalizeName(name);
    if (!espnId || !key) continue;
    rememberUnique(sourceIdByName, key, espnId);
    if (byName.has(key)) rememberUnique(candidateBySourceId, espnId, byName.get(key));
  }

  return ({ espnId, name }) => {
    if (espnId && byEspnId.has(espnId)) return byEspnId.get(espnId);
    const key = normalizeName(name);
    const candidate = byName.get(key);
    const sourceId = sourceIdByName.get(key);
    if (!candidate || sourceId === null || (espnId && espnId !== sourceId)) return null;
    if (!sourceId) return candidate;
    if (candidate.espnId && String(candidate.espnId) !== sourceId) return null;
    if (byEspnId.has(sourceId) && byEspnId.get(sourceId) !== candidate) return null;
    return candidateBySourceId.get(sourceId) === candidate ? candidate : null;
  };
}

async function collectEspnFights(months, request = fetch) {
  const fights = [];
  const participants = [];

  for (const window of buildMonthWindows(months)) {
    const response = await request(`${SCOREBOARD_URL}?dates=${window}`);
    if (!response.ok) {
      continue;
    }

    const payload = await response.json();

    for (const event of payload.events || []) {
      for (const competition of event.competitions || []) {
        const competitors = (competition.competitors || []).map((competitor) => ({
          espnId: getEspnCompetitorId(competitor),
          name: competitor.athlete?.displayName || competitor.athlete?.fullName || "",
          won: competitor.winner === true
        }));
        // Даже в бою без исхода может обнаружиться тёзка участника архива.
        participants.push(...competitors);
        if (competition.status?.type?.completed !== true || competitors.length !== 2 ||
            !competitors.every((competitor) => isNamedCompetitor(competitor.name))) {
          continue;
        }

        const date = new Date(competition.date || event.date);
        const [first, second] = competitors;
        if (!Number.isFinite(date.getTime()) || first.won === second.won ||
            (first.espnId && first.espnId === second.espnId) ||
            !normalizeName(first.name) || !normalizeName(second.name) ||
            normalizeName(first.name) === normalizeName(second.name) ||
            classifyWinnerlessResult(competition.status)) {
          continue;
        }

        fights.push({
          eventName: event.name || "UFC",
          date,
          round: competition.status?.period || null,
          time: competition.status?.displayClock || null,
          weightClass: competition.type?.abbreviation || null,
          method: parseMethod(competition),
          competitors
        });
      }
    }
  }

  return { fights, participants };
}

function dayIndex(date) {
  return Math.floor(date.getTime() / DAY_MS);
}

function isPending(result) {
  return ["", "результат уточняется", "result pending"].includes(result.trim().toLowerCase());
}

// Один бой бывает в двух окнах с разной датой и порядком участников.
// Выявляем противоречия до первой записи, чтобы порядок выдачи не решал исход.
function groupFights(fights) {
  const groups = new Map();
  const byIds = new Map();
  for (const fight of fights) {
    const key = fight.competitors.map((item) => normalizeName(item.name)).sort().join("|");
    const ids = fight.competitors.every((item) => item.espnId)
      ? fight.competitors.map((item) => item.espnId).sort().join("|")
      : null;
    const day = dayIndex(fight.date);
    const previous = [day, day - 1, day + 1].map((d) =>
      groups.get(`${key}|${d}`) || (ids && byIds.get(`${ids}|${d}`))).find(Boolean);
    if (!previous) {
      const group = { fight, conflicting: false };
      groups.set(`${key}|${day}`, group);
      if (ids) byIds.set(`${ids}|${day}`, group);
      continue;
    }
    for (const participant of fight.competitors) {
      const first = previous.fight.competitors.find((item) => normalizeName(item.name) === normalizeName(participant.name));
      if (!first || first.won !== participant.won || (first.espnId && participant.espnId && first.espnId !== participant.espnId)) {
        previous.conflicting = true;
      }
    }
  }
  return groups.values();
}

function planHistorySync(fighters, { fights, participants }) {
  const match = createHistoryMatcher(fighters, participants);
  const creates = [];
  const updates = [];
  const conflicts = [];
  const espnIdBackfill = new Map();
  const nameCollisions = [];
  let unmatched = 0;

  // На старых турнирах один боец мог выйти несколько раз за вечер.
  // Соперник, известный лишь по фамилии, должен однозначно находиться и
  // в нашей истории, и среди всех боёв этого бойца в скорборде.
  const cards = [];
  const byFighter = new Map();
  for (const { fight, conflicting } of groupFights(fights)) {
    const date = fight.date.toISOString().slice(0, 10);
    const sides = fight.competitors.map((athlete, index) => ({
      athlete, fighter: match(athlete), opponent: fight.competitors[1 - index],
      result: athlete.won ? "Победа" : "Поражение", day: dayIndex(fight.date)
    }));
    const mismatch = sides.find(({ athlete, fighter }) => fighter && !matchesName(fighter.name, athlete.name));
    if (conflicting || mismatch || (sides[0].fighter && sides[0].fighter === sides[1].fighter)) {
      conflicts.push({
        date, reason: conflicting ? "conflicting_espn_rows" : "fighter_mismatch",
        competitors: fight.competitors.map((item) => item.name),
        slug: mismatch?.fighter.slug, localName: mismatch?.fighter.name
      });
      continue;
    }

    const known = sides.filter((side) => side.fighter);
    unmatched += 2 - known.length;
    cards.push({ fight, date, sides: known });
    for (const side of known) {
      const id = side.fighter.id;
      if (!byFighter.has(id)) byFighter.set(id, []);
      byFighter.get(id).push(side);
    }
  }

  for (const { fight, date, sides } of cards) {
    const before = conflicts.length;
    for (const side of sides) {
      const { fighter, opponent, result, day } = side;
      // Полночь даты турнира и фактическое время боя на следующий день
      // могут различаться более чем на 24 часа.
      const nearby = fighter.recentFights.filter((row) => Math.abs(dayIndex(row.date) - day) <= PROFILE_DAY_WINDOW);
      if (!nearby.length) continue;
      const others = byFighter.get(fighter.id).filter((other) => other !== side && Math.abs(other.day - day) <= PROFILE_DAY_WINDOW);
      const exact = nearby.filter((row) => normalizeName(row.opponentName) === normalizeName(opponent.name));
      const candidates = exact.length ? exact : nearby.filter((row) => matchesName(row.opponentName, opponent.name, true));
      const existing = candidates[0];
      // Например, четвертьфинал уже в истории, а полуфинал в тот же день
      // только пришёл. Считаем его новым, если остальные строки уже точно
      // объясняются другими участниками этого турнира.
      if (!existing && nearby.every((row) => others.some((other) =>
        normalizeName(row.opponentName) === normalizeName(other.opponent.name)))) continue;
      const ambiguous = candidates.length > 1 || (existing && !exact.length &&
        others.some((other) => matchesName(existing.opponentName, other.opponent.name, true)));

      if (!exact.length) {
        nameCollisions.push({
          slug: fighter.slug, date, espnOpponent: opponent.name, ourOpponents: nearby.map((row) => row.opponentName),
          sameFighter: !!existing && !ambiguous,
          possibleTypo: !existing && nearby.some((row) => looksLikeSamePerson(row.opponentName, opponent.name))
        });
      }
      if (!existing || ambiguous) {
        conflicts.push({ slug: fighter.slug, date, opponent: opponent.name, reason: "opponent_mismatch",
          candidates: nearby.map((row) => row.opponentName) });
        continue;
      }
      if (existing.result !== result && !isPending(existing.result)) {
        conflicts.push({ reason: "known_result", slug: fighter.slug, date, id: existing.id, opponent: opponent.name,
          localOpponent: existing.opponentName, from: existing.result, to: result });
        continue;
      }
      side.existing = existing;
      side.expand = !exact.length && opponent.name.length > existing.opponentName.length;
    }

    // Не создаём вторую победу или второе поражение у соперника, когда
    // хотя бы одна сторона этого же боя требует проверки.
    if (conflicts.length !== before) continue;
    for (const { athlete, fighter, opponent, result, existing, expand } of sides) {
      if (athlete.espnId && !fighter.espnId) espnIdBackfill.set(fighter.id, athlete.espnId);
      if (existing) {
        const data = {};
        if (expand) {
          data.opponentName = opponent.name;
          data.opponentNameRu = transliterateName(opponent.name);
        }
        if (isPending(existing.result)) data.result = result;
        if (Object.keys(data).length) {
          const { id, updatedAt, result: originalResult } = existing;
          updates.push({ where: { id, fighterId: fighter.id, updatedAt, result: originalResult }, data });
        }
        continue;
      }

      creates.push({
        fighterId: fighter.id,
        slug: fighter.slug,
        opponentName: opponent.name,
        opponentNameRu: transliterateName(opponent.name),
        eventName: fight.eventName,
        result,
        method: fight.method,
        date: fight.date,
        round: fight.round,
        time: fight.time,
        weightClass: fight.weightClass,
        notes: null
      });
    }
  }
  return { creates, updates, conflicts, espnIdBackfill, nameCollisions, unmatched };
}

async function syncHistory(db, months, apply, request = fetch) {
  const fighters = await db.fighter.findMany({
    select: { id: true, slug: true, name: true, espnId: true, recentFights: {
      select: { id: true, opponentName: true, date: true, result: true, updatedAt: true }
    } }
  });
  const source = await collectEspnFights(months, request);
  const { creates, updates, conflicts, espnIdBackfill, nameCollisions, unmatched } = planHistorySync(fighters, source);
  const resultsRevealed = updates.filter((item) => item.data.result).length;
  const summary = {
    mode: apply ? "apply" : "dry-run",
    monthsScanned: months,
    espnFights: source.fights.length,
    unmatchedParticipants: unmatched,
    newRows: creates.length,
    skippedNameCollisions: nameCollisions.filter((item) => !item.sameFighter).length,
    collisionsSameFighter: nameCollisions.filter((item) => item.sameFighter).length,
    collisionsRepaired: updates.filter((item) => item.data.opponentName).length,
    resultsCorrected: resultsRevealed,
    resultsRevealed,
    resultConflicts: conflicts.filter((item) => item.reason === "known_result").length,
    conflicts,
    espnIdBackfill: espnIdBackfill.size
  };

  if (!apply) return { ...summary, sampleCollisions: nameCollisions.slice(0, 20), sampleNew: creates.slice(0, 3) };

  // Уникальное поле espnId в корне WhereUniqueInput не принимает null.
  for (const [fighterId, espnId] of espnIdBackfill) {
    await db.fighter.update({ where: { id: fighterId, AND: { espnId: null } }, data: { espnId } });
  }
  // Если во время синка исход уже исправлен, update с проверкой исходного
  // состояния остановит запись до добавления обратной строки.
  for (const update of updates) await db.fighterRecentFight.update(update);
  for (const { slug, ...data } of creates) await db.fighterRecentFight.create({ data });
  return summary;
}

async function main() {
  const summary = await syncHistory(prisma, Number(parseArgValue("--months", "12")), process.argv.includes("--apply"));
  console.log(JSON.stringify(summary, null, 1));
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error.message || error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

module.exports = { normalizeName, looksLikeSamePerson, buildMonthWindows, parseMethod, createHistoryMatcher, collectEspnFights, syncHistory };
