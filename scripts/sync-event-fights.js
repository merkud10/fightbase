#!/usr/bin/env node

const { PrismaClient } = require("@prisma/client");

const { parseArgs } = require("./fighter-import-utils");
const { fighterNameKey, findExactFighterMatch, findFighterByNameKey } = require("./fighter-name-matching");
const { getEspnCompetitorId, isNamedCompetitor } = require("./espn-roster-utils");
const { parseResultTime } = require("./espn-result-time");
const { resolveWinnerlessResults } = require("./espn-winnerless-result");
const { planExistingFightUpdate } = require("./fight-card-update");

const prisma = new PrismaClient();
const FIGHTER_SELECT = { id: true, slug: true, name: true, espnId: true };

class FighterIdentityConflict extends Error {}

const ESPN_SCOREBOARD_URL = "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard";

const WEIGHT_CLASS_MAP = {
  Strawweight: "Strawweight",
  Flyweight: "Flyweight",
  Bantamweight: "Bantamweight",
  Featherweight: "Featherweight",
  Lightweight: "Lightweight",
  Welterweight: "Welterweight",
  Middleweight: "Middleweight",
  "Light Heavyweight": "Light Heavyweight",
  Heavyweight: "Heavyweight",
  "W Strawweight": "Women's Strawweight",
  "W Flyweight": "Women's Flyweight",
  "W Bantamweight": "Women's Bantamweight",
  "W Featherweight": "Women's Featherweight"
};

function slugify(text) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

async function generateFightSlug(fighterASlug, fighterBSlug, db) {
  const baseSlug = `${slugify(fighterASlug)}-vs-${slugify(fighterBSlug)}`;
  let slug = baseSlug;
  let counter = 2;

  while (await db.fight.findUnique({ where: { slug } })) {
    slug = `${baseSlug}-${counter}`;
    counter++;
  }

  return slug;
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(30000)
  });

  if (!response.ok) {
    throw new Error(`ESPN API HTTP ${response.status} for ${url}`);
  }

  return response.json();
}

function parseMethod(competition) {
  const details = competition.details || [];

  for (const detail of details) {
    const text = detail.type?.text || "";
    // «Submission Attempt», «Takedown Attempt» — события хода боя, а не исход.
    if (/attempt/i.test(text)) continue;
    if (text.includes("Decision")) return "Decision";
    if (text.includes("Submission")) return "Submission";
    if (text.includes("Kotko") || text.includes("KO") || text.includes("TKO")) return "KO/TKO";
    if (/no[\s-]*contest|\bn\/?c\b/i.test(text)) return "No Contest";
    if (/draw/i.test(text)) return "Draw";
  }

  return null;
}

function parseResultType(competition, winnerOrder) {
  if (competition.status?.type?.completed !== true) return null;
  if (winnerOrder) return "win";

  const resultText = [
    competition.status?.type?.name,
    competition.status?.type?.description,
    competition.status?.type?.detail,
    competition.status?.type?.shortDetail,
    ...(competition.details || []).map((detail) => detail.type?.text)
  ]
    .filter(Boolean)
    .join(" ");

  if (/no[\s-]*contest|\bn\/?c\b/i.test(resultText)) return "no_contest";
  if (/draw/i.test(resultText)) return "draw";
  return null;
}

function inferStage(reversedIndex, total) {
  if (reversedIndex < 5 || reversedIndex < Math.ceil(total * 0.4)) {
    return "main_card";
  }
  if (reversedIndex < 9 || reversedIndex < Math.ceil(total * 0.7)) {
    return "prelims";
  }
  return "early_prelims";
}

function parseFightCompetitor(competitor) {
  const name = competitor.athlete?.displayName || competitor.athlete?.fullName || "Unknown";
  return { name, slug: slugify(name), espnId: getEspnCompetitorId(competitor) };
}

function parseFightsFromEspn(data) {
  const event = data.events?.[0];
  if (!event) return [];

  const competitions = [...(event.competitions || [])].reverse();
  const total = competitions.length;
  const fights = [];

  for (let i = 0; i < total; i++) {
    const comp = competitions[i];
    const competitors = comp.competitors || [];
    if (competitors.length < 2) continue;

    const fighterA = competitors.find((c) => c.order === 1) || competitors[0];
    const fighterB = competitors.find((c) => c.order === 2) || competitors[1];

    const isCompleted = comp.status?.type?.completed === true;
    const weightClassRaw = comp.type?.abbreviation || "";
    const weightClass = WEIGHT_CLASS_MAP[weightClassRaw] || weightClassRaw;

    let winnerOrder = null;
    if (isCompleted) {
      if (fighterA.winner === true) winnerOrder = "a";
      else if (fighterB.winner === true) winnerOrder = "b";
    }

    const method = isCompleted ? parseMethod(comp) : null;
    const resultType = parseResultType(comp, winnerOrder);
    const resultRound = isCompleted ? (comp.status?.period ?? null) : null;
    const resultTime = isCompleted && method !== "Decision" ? parseResultTime(comp) : null;
    const boutOrder = fights.length + 1;

    fights.push({
      stage: inferStage(i, total),
      boutOrder,
      isMainEvent: boutOrder === 1,
      weightClass: weightClass || "Unknown",
      fighterA: parseFightCompetitor(fighterA),
      fighterB: parseFightCompetitor(fighterB),
      espnEventId: event.id ? String(event.id) : null,
      espnCompetitionId: comp.id ? String(comp.id) : null,
      hasResult: isCompleted,
      winnerOrder,
      resultType,
      method,
      resultRound,
      resultTime
    });
  }

  return fights;
}

async function findFighterByName(name, db) {
  const slug = slugify(name);
  const fighterToMatch = { name, slug };

  const bySlug = await db.fighter.findUnique({
    where: { slug },
    select: FIGHTER_SELECT
  });
  if (bySlug) return findExactFighterMatch(fighterToMatch, [bySlug]);

  const byName = await db.fighter.findMany({
    where: { name: { equals: name.trim(), mode: "insensitive" } },
    select: FIGHTER_SELECT
  });
  if (byName.length > 1) throw new FighterIdentityConflict(`Ambiguous fighter name: ${name}`);
  return findExactFighterMatch(fighterToMatch, byName);
}

// «Michael Aswell Jr.» при живом профиле «Michael Aswell», «Liu Ce» при «Ce Liu»:
// буквальное сравнение имён таких бойцов не находило и заводило пустой дубль.
async function findFighterByNameVariants(name, db) {
  const key = fighterNameKey(name);
  const longest = key
    .split(" ")
    .sort((a, b) => b.length - a.length)[0];
  if (!longest || longest.length < 3) return null;

  const candidates = await db.fighter.findMany({
    where: { name: { contains: longest, mode: "insensitive" } },
    select: FIGHTER_SELECT
  });
  const match = findFighterByNameKey(name, candidates);
  if (!match && candidates.some((fighter) => fighterNameKey(fighter.name) === key)) {
    throw new FighterIdentityConflict(`Ambiguous fighter name: ${name}`);
  }
  return match;
}

async function findExistingFighter(name, espnId, db) {
  if (espnId) {
    const byEspnId = await db.fighter.findUnique({
      where: { espnId },
      select: FIGHTER_SELECT
    });
    if (byEspnId) return byEspnId;
  }
  const match = (await findFighterByName(name, db)) ?? (await findFighterByNameVariants(name, db));
  if (espnId && match?.espnId && match.espnId !== espnId) {
    throw new FighterIdentityConflict(`ESPN ID conflict for ${name}: expected ${espnId}, stored ${match.espnId}`);
  }
  return match;
}

async function ensureFighter(name, espnId = null, db = prisma) {
  if (!isNamedCompetitor(name)) espnId = null;
  const existing = await findExistingFighter(name, espnId, db);
  const slug = slugify(name);
  const key = fighterNameKey(name);
  try {
    if (existing) {
      // Совпадения слага достаточно для старого боя, но не для привязки ID.
      if (!espnId || existing.espnId || !key || fighterNameKey(existing.name) !== key) return existing;
      return await db.fighter.update({
        where: { id: existing.id, name: existing.name, AND: { espnId: existing.espnId ?? null } },
        data: { espnId },
        select: FIGHTER_SELECT
      });
    }

    const promotion = await db.promotion.findUnique({ where: { slug: "ufc" } });
    const fighter = await db.fighter.create({
      data: {
        slug, name, espnId,
        status: "active",
        country: "",
        record: "",
        weightClass: "",
        bio: "",
        age: 0,
        heightCm: 0,
        reachCm: 0,
        team: "",
        style: "",
        promotionId: promotion?.id ?? ""
      },
      select: FIGHTER_SELECT
    });
    console.log(`  [new fighter] ${name} -> ${slug}`);
    return fighter;
  } catch (error) {
    // Параллельный импорт мог создать карточку или занять ID. Перечитываем
    // результат без повторной записи и без создания дубля со слагом «-2».
    if (error?.code !== "P2002" && error?.code !== "P2025") throw error;
    const current = await findExistingFighter(name, espnId, db);
    if (current && (!existing || current.id === existing.id) && fighterNameKey(current.name) === key) return current;
    throw new FighterIdentityConflict(`Concurrent fighter change for ${name} (ESPN ${espnId})`);
  }
}

function buildFightKey(fighterAId, fighterBId) {
  return [fighterAId, fighterBId].sort().join(":");
}

async function syncEventFightCard(event, db = prisma, loadJson = fetchJson) {
  const eventDate = new Date(event.date);
  const datesToTry = [];

  for (const offset of [0, -1, 1]) {
    const d = new Date(eventDate);
    d.setUTCDate(d.getUTCDate() + offset);
    datesToTry.push(d.toISOString().slice(0, 10).replace(/-/g, ""));
  }

  let parsedFights = [];

  for (const d of datesToTry) {
    try {
      const data = await loadJson(`${ESPN_SCOREBOARD_URL}?dates=${d}`);
      parsedFights = parseFightsFromEspn(data);
      if (parsedFights.length > 0) break;
    } catch (error) {
      console.warn(`  ESPN fetch for date ${d} failed: ${error.message}`);
    }
  }

  if (parsedFights.length === 0) {
    return {
      eventSlug: event.slug,
      created: 0,
      updated: 0,
      removed: 0,
      skipped: true
    };
  }

  await resolveWinnerlessResults(parsedFights, loadJson);

  const existingFights = await db.fight.findMany({
    where: { eventId: event.id },
    include: {
      fighterA: { select: { id: true, slug: true } },
      fighterB: { select: { id: true, slug: true } }
    }
  });

  const existingByKey = new Map(existingFights.map((fight) => [buildFightKey(fight.fighterAId, fight.fighterBId), fight]));
  const seenKeys = new Set();

  let created = 0;
  let updated = 0;
  let conflicts = 0;

  for (const parsedFight of parsedFights) {
    let fighterA, fighterB;
    try {
      fighterA = await ensureFighter(parsedFight.fighterA.name, parsedFight.fighterA.espnId, db);
      fighterB = await ensureFighter(parsedFight.fighterB.name, parsedFight.fighterB.espnId, db);
      if (fighterA.id === fighterB.id) throw new FighterIdentityConflict(`Same fighter on both sides: ${fighterA.slug}`);
    } catch (error) {
      if (!(error instanceof FighterIdentityConflict)) throw error;
      conflicts++;
      console.warn(`[skipped fight] ${event.slug} ${parsedFight.espnCompetitionId}: ${error.message}`);
      continue;
    }
    const key = buildFightKey(fighterA.id, fighterB.id);
    seenKeys.add(key);

    const winnerFighterId = parsedFight.winnerOrder === "a" ? fighterA.id
      : parsedFight.winnerOrder === "b" ? fighterB.id
      : null;

    const data = {
      stage: parsedFight.stage,
      boutOrder: parsedFight.boutOrder,
      isMainEvent: parsedFight.isMainEvent,
      weightClass: parsedFight.weightClass,
      status: parsedFight.hasResult ? "completed" : "scheduled",
      fighterAId: fighterA.id,
      fighterBId: fighterB.id,
      eventId: event.id,
      resultType: parsedFight.hasResult ? parsedFight.resultType : null,
      winnerFighterId: parsedFight.hasResult ? winnerFighterId : null,
      method: parsedFight.hasResult ? parsedFight.method : null,
      resultRound: parsedFight.hasResult ? parsedFight.resultRound : null,
      resultTime: parsedFight.hasResult ? parsedFight.resultTime : null
    };

    const existing = existingByKey.get(key);
    if (existing) {
      const updateData = planExistingFightUpdate(data);
      if (!existing.slug) {
        updateData.slug = await generateFightSlug(fighterA.slug, fighterB.slug, db);
      }
      await db.fight.update({
        where: { id: existing.id },
        data: updateData
      });
      updated += 1;
      continue;
    }

    data.slug = await generateFightSlug(fighterA.slug, fighterB.slug, db);
    await db.fight.create({ data });
    created += 1;
  }

  // При неполном сопоставлении отсутствие пары ещё не означает отмену боя.
  const staleFightIds = conflicts ? [] : existingFights
    .filter((fight) => !seenKeys.has(buildFightKey(fight.fighterAId, fight.fighterBId)))
    .map((fight) => fight.id);

  if (staleFightIds.length > 0) {
    // Сравнение пары под анонсированный бой успевает собрать поисковый спрос;
    // без боя оно ушло бы в noindex — закрепляем пару до удаления боя.
    const isPlaceholder = (slug) => String(slug || "").split("-").some((part) => part === "tba" || part === "tbd");
    const staleScheduled = existingFights.filter(
      (fight) =>
        staleFightIds.includes(fight.id) &&
        fight.status === "scheduled" &&
        !isPlaceholder(fight.fighterA.slug) &&
        !isPlaceholder(fight.fighterB.slug)
    );
    for (const fight of staleScheduled) {
      const [fighterAId, fighterBId] = [fight.fighterAId, fight.fighterBId].sort();
      await db.pinnedComparePair.upsert({
        where: { fighterAId_fighterBId: { fighterAId, fighterBId } },
        create: { fighterAId, fighterBId, reason: "cancelled-fight" },
        update: {}
      });
    }

    await db.fight.deleteMany({
      where: {
        id: { in: staleFightIds },
        status: "scheduled"
      }
    });
  }

  const allFightsCompleted = conflicts === 0 && parsedFights.length > 0 && parsedFights.every((f) => f.hasResult);
  if (allFightsCompleted && event.status !== "completed") {
    await db.event.update({
      where: { id: event.id },
      data: { status: "completed" }
    });
  }

  return {
    eventSlug: event.slug,
    created,
    updated,
    removed: staleFightIds.length,
    conflicts,
    skipped: false,
    completedEvent: allFightsCompleted
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const limit = Number(args.limit || 0) || null;
  const eventSlug = String(args.event || "").trim();
  const recentCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const events = await prisma.event.findMany({
    where: {
      promotion: { slug: "ufc" },
      OR: [
        { status: { in: ["upcoming", "live"] } },
        { status: "completed", date: { gte: recentCutoff } }
      ],
      ...(eventSlug ? { slug: eventSlug } : {})
    },
    orderBy: { date: "asc" },
    take: limit ?? undefined
  });

  if (events.length === 0) {
    console.log("No UFC events found for fight-card sync.");
    return;
  }

  console.log(`Syncing fight cards for ${events.length} event(s) via ESPN API...`);

  let created = 0;
  let updated = 0;
  let removed = 0;
  let skipped = 0;

  for (const event of events) {
    try {
      const result = await syncEventFightCard(event);
      created += result.created;
      updated += result.updated;
      removed += result.removed;
      skipped += result.skipped ? 1 : 0;

      if (result.skipped) {
        console.log(`[skipped] ${result.eventSlug}: no fight card found on ESPN`);
      } else {
        const suffix = result.completedEvent ? " [EVENT COMPLETED]" : "";
        console.log(
          `[synced] ${result.eventSlug}: created ${result.created}, updated ${result.updated}, removed ${result.removed}${suffix}`
        );
      }
    } catch (error) {
      skipped += 1;
      console.error(`[failed] ${event.slug}: ${error.message || error}`);
    }
  }

  console.log("");
  console.log("Fight card sync summary");
  console.log(`Created: ${created}`);
  console.log(`Updated: ${updated}`);
  console.log(`Removed: ${removed}`);
  console.log(`Skipped: ${skipped}`);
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

module.exports = { ensureFighter, parseFightsFromEspn, syncEventFightCard };
