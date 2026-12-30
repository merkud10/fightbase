#!/usr/bin/env node

// node scripts/sync-fighter-records.js [--daily|--event-night|--all] [--apply]
// Без режима — проверка нижней границы по всей базе без сетевых запросов.
// Повторный запуск безопасен: от ESPN берём полный рекорд, не прибавляем исходы.
const { PrismaClient } = require("@prisma/client");
const { ATHLETE_URL, fetchJson, REQUEST_DELAY_MS, sleep } = require("./espn-enrich");
const { extractEspnAthleteProfile } = require("./espn-roster-utils");
const { buildRecordEvidence } = require("./fighter-record-history");
const { normalizeRecord, canAdvanceRecord, hasRecord, sameEspnAthlete, recordSourceId, isOverturnedRecord, isRejectedCareerRecord } = require("./fighter-record");
const { isNamedCompetitor } = require("./espn-roster-utils");
const { syncBioRecord } = require("./bio-record");

const DAY = 86400000;
const CYCLE = 28;

function belowMinimum(record, { wins, losses, draws }) {
  const values = (normalizeRecord(record) || "0-0-0").split("-").map(Number);
  return [wins, losses, draws].some((n, i) => n > values[i]);
}

function dueForCheck(fighter, evidence, mode, now) {
  if (!isNamedCompetitor(fighter.name) || !/^[1-9]\d*$/.test(recordSourceId(fighter))) return false;
  if (mode === "all") return true;
  if (mode === "event-night") return Boolean(evidence.latestCard && now - evidence.latestCard <= 2 * DAY);
  if (mode !== "daily") return false;
  if (evidence.latest && now - evidence.latest <= 7 * DAY) return true;
  // Не привязываемся к updatedAt: его меняют фотографии, новости и холостые синки.
  let group = 0;
  for (const char of fighter.slug) group = (group * 31 + char.charCodeAt(0)) % CYCLE;
  return group === Math.floor(now.getTime() / DAY) % CYCLE;
}

async function loadRecords(db, now = new Date()) {
  const fighters = await db.fighter.findMany({
    select: {
      id: true, name: true, slug: true, record: true, espnId: true, updatedAt: true, bio: true, bioEn: true,
      winsByKnockout: true, winsBySubmission: true, winsByDecision: true,
      recentFights: { select: { date: true, result: true, eventName: true, opponentName: true } }
    }
  });
  const side = { select: { name: true, slug: true } };
  const cards = await db.fight.findMany({
    where: { status: "completed", event: { status: { in: ["live", "completed"] } } },
    select: {
      fighterAId: true, fighterBId: true, fighterA: side, fighterB: side,
      event: { select: { name: true, date: true, status: true } },
      status: true, winnerFighterId: true, resultType: true
    }
  });
  const byFighter = new Map();
  for (const card of cards) {
    for (const id of [card.fighterAId, card.fighterBId]) {
      if (!byFighter.has(id)) byFighter.set(id, []);
      byFighter.get(id).push(card);
    }
  }
  return fighters.map(fighter => ({
    fighter, evidence: buildRecordEvidence(fighter, byFighter.get(fighter.id) || [], now)
  }));
}

function planRecord(fighter, evidence, profile) {
  if (!sameEspnAthlete(fighter, recordSourceId(fighter), profile)) return { reason: "identity" };
  const record = normalizeRecord(profile.record);
  if (!hasRecord(record)) return { reason: "empty" };
  if (isOverturnedRecord(profile, evidence.latest)) return { reason: "overturned" };
  if (isRejectedCareerRecord(fighter, record, evidence.latest)) return { reason: "rejected" };
  if (belowMinimum(record, evidence.confirmed)) return { reason: "contradiction" };
  if (normalizeRecord(fighter.record) === record) return { reason: "equal" };
  if (!canAdvanceRecord(fighter.record, record)) return { reason: "review" };
  const data = recordFields(fighter, record);
  const wins = Number(record.split("-")[0]);
  // Не выводим победы решением из остатка: бывают DQ и другие исходы.
  const ko = profile.koWins ?? fighter.winsByKnockout ?? 0;
  const sub = profile.subWins ?? fighter.winsBySubmission ?? 0;
  if (ko + sub + (fighter.winsByDecision || 0) <= wins
    && ko >= (fighter.winsByKnockout || 0) && sub >= (fighter.winsBySubmission || 0)) {
    if (ko > (fighter.winsByKnockout || 0)) data.winsByKnockout = ko;
    if (sub > (fighter.winsBySubmission || 0)) data.winsBySubmission = sub;
  }
  return { reason: "advance", data };
}

function recordFields(fighter, record) {
  const data = { record };
  for (const [field, language] of [["bio", "ru"], ["bioEn", "en"]]) {
    const next = syncBioRecord(fighter[field], record, language);
    if (next !== fighter[field]) data[field] = next;
  }
  return data;
}

function applyRecord(db, fighter, data) {
  const { id, espnId, updatedAt, record } = fighter;
  return db.fighter.updateMany({ where: { id, espnId, updatedAt, record }, data });
}

async function main(db, args) {
  const modes = args.filter(arg => ["--daily", "--event-night", "--all"].includes(arg));
  const apply = args.includes("--apply");
  if (modes.length > 1 || (apply && (!modes.length || args.includes("--dry-run")))) {
    throw new Error("Specify one mode: --daily, --event-night or --all. Default: dry run.");
  }
  const mode = modes[0]?.slice(2) || "audit";
  const now = new Date();
  const records = await loadRecords(db, now);
  const stats = {
    updated: 0, mode, total: records.length, belowHistory: 0, missingWithHistory: 0,
    unlinked: 0, checked: 0, planned: 0, failed: 0, skipped: 0, review: 0
  };
  const queue = [];
  for (const entry of records) {
    const { fighter, evidence } = entry;
    if (!recordSourceId(fighter)) stats.unlinked++;
    if (belowMinimum(fighter.record, evidence.history)) {
      const field = hasRecord(fighter.record) ? "belowHistory" : "missingWithHistory";
      stats[field]++;
      if (mode === "audit") console.log(field, fighter.slug, fighter.record, evidence.history);
    }
    if (dueForCheck(fighter, evidence, mode, now)) queue.push(entry);
  }
  queue.sort((a, b) => (b.evidence.latest || 0) - (a.evidence.latest || 0));
  let consecutiveFailures = 0;
  for (const { fighter, evidence } of queue) {
    if (stats.checked) await sleep(REQUEST_DELAY_MS);
    stats.checked++;
    let profile;
    try {
      profile = extractEspnAthleteProfile(await fetchJson(ATHLETE_URL + "/" + recordSourceId(fighter)));
      consecutiveFailures = 0;
    } catch (error) {
      stats.failed++;
      console.warn("[failed]", fighter.slug, error.message);
      if (++consecutiveFailures >= 4 || /HTTP (429|403)/.test(error.message)) break;
      continue;
    }
    const plan = planRecord(fighter, evidence, profile);
    if (!plan.data) {
      if (plan.reason !== "equal") {
        stats.review++;
        console.warn("[review]", fighter.slug, plan.reason, fighter.record, profile.record);
      }
      continue;
    }
    stats.planned++;
    if (!apply) console.log("[would update]", fighter.slug, fighter.record, plan.data.record);
    else if ((await applyRecord(db, fighter, plan.data)).count === 1) stats.updated++;
    else stats.skipped++;
  }
  console.log(JSON.stringify(stats));
  if (stats.failed || stats.checked < queue.length) process.exitCode = 1;
}

module.exports = { applyRecord, belowMinimum, dueForCheck, loadRecords, planRecord, recordFields };

if (require.main === module) {
  const db = new PrismaClient();
  main(db, process.argv.slice(2))
    .catch(error => { console.error(error.message); process.exitCode = 1; })
    .finally(() => db.$disconnect());
}
