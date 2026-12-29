// Нижняя граница рекорда, а не полный рекорд карьеры. Ноль означает лишь,
// что подтверждений соответствующего исхода в доступной истории нет.
const { fighterNameKey } = require("./fighter-name-matching");

const DAY_MS = 86_400_000;
const PROFILE_RESULTS = new Map([
  ["победа", "wins"], ["win", "wins"], ["w", "wins"],
  ["поражение", "losses"], ["loss", "losses"], ["l", "losses"],
  ["ничья", "draws"], ["draw", "draws"], ["d", "draws"],
  ["несостоявшийся бой", "nc"], ["no contest", "nc"], ["nc", "nc"], ["n c", "nc"]
]);

function normalizeLabel(value) {
  return typeof value === "string" ? value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() : "";
}

function isExhibition(eventName) {
  const name = normalizeLabel(eventName);
  if (/\bexhibition (?:bout|fight|match)\b|\bexhibition$|выставочный бой/.test(name)) return true;
  // Сезон TUF и его официальный финал — разные турниры. DWCS учитываем.
  if (!/\b(?:ultimate fighter|tuf)\b/.test(name)) return false;
  if (/\b(?:semi|quarter) ?finals?\b/.test(name)) return true;
  if (/\bfinal(?:e|s)?\b/.test(name)) return false;
  return /\b(?:ultimate fighter|tuf|season|episode) \d+\b/.test(name);
}

function validName(name, slug) {
  if (typeof name !== "string" || !/\p{L}/u.test(name)) return false;
  return !/\b(?:tba|tbd|unknown)\b|^opponent$|соперник не указан/.test(normalizeLabel(name))
    && !/\b(?:tba|tbd)\b/.test(normalizeLabel(slug));
}

function validId(id) {
  return typeof id === "string" && id.trim().length > 0;
}

function cardResult(fight, fighter) {
  if (fight?.status !== "completed" || !["completed", "live"].includes(fight.event?.status)) return null;
  const { fighterAId: a, fighterBId: b, resultType, winnerFighterId: winner } = fight;
  if (!validId(a) || !validId(b) || a === b || (fighter.id !== a && fighter.id !== b)) return null;
  const opponent = fighter.id === a ? fight.fighterB : fight.fighterA;
  if (!validName(opponent?.name, opponent?.slug) || (fighter.slug && opponent.slug === fighter.slug)) return null;
  if (fighterNameKey(opponent.name) === fighterNameKey(fighter.name)) return null;
  if (resultType === "draw" && winner === null) return "draws";
  if (resultType === "no_contest" && winner === null) return "nc";
  if (resultType !== "win" || (winner !== a && winner !== b)) return null;
  return winner === fighter.id ? "wins" : "losses";
}

function buildRecordEvidence(fighter, fights, now = new Date()) {
  const confirmed = { wins: 0, losses: 0, draws: 0 };
  const evidence = { confirmed, history: { ...confirmed }, conflicts: 0, latest: null, latestCard: null };
  if (!validId(fighter?.id) || !validName(fighter.name, fighter.slug)) return evidence;

  const entries = [];
  function add(date, eventName, result, fromCard) {
    if (!result || !(date instanceof Date) || !(date <= now) || isExhibition(eventName)) return;
    entries.push({ date, day: Math.floor(date.getTime() / DAY_MS), result, fromCard });
  }
  for (const fight of Array.isArray(fights) ? fights : []) {
    add(fight?.event?.date, fight?.event?.name, cardResult(fight, fighter), true);
  }
  for (const row of Array.isArray(fighter.recentFights) ? fighter.recentFights : []) {
    if (!validName(row?.opponentName) || fighterNameKey(row.opponentName) === fighterNameKey(fighter.name)) continue;
    add(row.date, row.eventName, PROFILE_RESULTS.get(normalizeLabel(row.result)), false);
  }

  // Дата карточки — календарный день UTC, у профиля бывает время самого боя.
  // На близких датах даже разные написания или сокращения имени не дают
  // оснований увеличить счётчик дважды. Приоритет за исходом и датой карточки.
  entries.sort((a, b) => Number(b.fromCard) - Number(a.fromCard) || b.date - a.date);
  const groups = [];
  for (const entry of entries) {
    const group = groups.find((candidate) => Math.abs(candidate.day - entry.day) <= 2);
    if (!group) {
      groups.push({ ...entry, conflict: false });
    } else if (group.result !== entry.result) {
      group.conflict = true;
      if (group.fromCard === entry.fromCard) group.result = null;
    }
  }
  for (const group of groups) {
    if (group.conflict) evidence.conflicts++;
    // Два несовместимых исхода одинаковой надёжности — не угадываем.
    if (!group.result) continue;
    if (group.fromCard && (!evidence.latestCard || group.date > evidence.latestCard)) evidence.latestCard = new Date(group.date);
    if (!evidence.latest || group.date > evidence.latest) evidence.latest = new Date(group.date);
    // NC исключает старый W/L из профиля при пересмотре, не добавляя ничью.
    if (group.result === "nc") continue;
    if (group.fromCard) evidence.confirmed[group.result]++;
    evidence.history[group.result]++;
  }
  return evidence;
}

module.exports = { buildRecordEvidence };
