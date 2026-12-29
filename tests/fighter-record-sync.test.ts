import assert from "node:assert/strict";
import test from "node:test";

const { normalizeRecord, canAdvanceRecord, hasRecord } = require("../scripts/fighter-record");
const { dueForCheck, planRecord, applyRecord, loadRecords, belowMinimum } = require("../scripts/sync-fighter-records");

const now = new Date("2026-12-29");
const fighter = {
  slug: "ilia-topuria", name: "Ilia Topuria", espnId: "4350812", id: "it",
  record: "17-0-0", updatedAt: now, bio: "Его профессиональный рекорд — 17 побед без поражений.",
  bioEn: "His record is 17-0."
};
const profile = { espnId: "4350812", name: "Ilia Topuria", record: "17-1-0" };
const june = new Date("2026-06-15");
const evidence = { confirmed: { wins: 0, losses: 1, draws: 0 }, latestCard: june, latest: june };

test("missed loss changes record and biographies once, including after a repeated import", () => {
  assert.ok(belowMinimum(fighter.record, evidence.confirmed));
  const plan = planRecord(fighter, evidence, profile);
  assert.deepEqual(plan.data, {
    record: "17-1-0", bio: "Его профессиональный рекорд — 17 побед и 1 поражение.", bioEn: "His record is 17-1-0."
  });
  assert.equal(planRecord({ ...fighter, ...plan.data }, evidence, profile).reason, "equal");
  assert.equal(planRecord(fighter, evidence, { ...profile, record: "17-0" }).reason, "contradiction");
  assert.equal(planRecord(fighter, evidence, { ...profile, record: "16-2" }).reason, "review");
  assert.equal(planRecord(fighter, evidence, { ...profile, espnId: "77" }).reason, "identity");
  assert.equal(planRecord(fighter, evidence, { ...profile, name: "Another Topuria" }).reason, "identity");
  assert.equal(planRecord(fighter, evidence, { ...profile, record: "0-0-0" }).reason, "empty");
});

test("unknown, zero, scoped, lower, or overturned records cannot replace a professional record", () => {
  for (const bad of [null, "", "-", "0-0", "0-0-0(В-П-Н)", "17-0-0 UFC", "2-1-0-1"]) {
    assert.equal(hasRecord(bad), false);
    assert.equal(canAdvanceRecord("1-0", bad), false);
  }
  assert.equal(normalizeRecord(" 17–1 (В-П-Н)"), "17-1-0");
  assert.equal(canAdvanceRecord("", "15-1"), true);
  assert.equal(canAdvanceRecord("0-0-0(В-П-Н)", "15-1"), true);
  assert.equal(canAdvanceRecord("17-0-1", "19-1-0"), false);
  assert.equal(canAdvanceRecord("15-1", "15-1-0"), false);
  assert.equal(canAdvanceRecord("15-1", "15-1-1"), true);
});

test("verified alternate names update the right profile without taking over its sibling's id", () => {
  const alternate = { ...fighter, slug: "zachary-reese", name: "Zachary Reese", espnId: null, record: "10-3-0" };
  const athlete = { name: "Zach Reese", espnId: "5143223", record: "11-4-0", koWins: 5, subWins: 4 };
  assert.equal(dueForCheck(alternate, evidence, "event-night", june), true);
  const { data } = planRecord(alternate, evidence, athlete);
  assert.equal(data.record, "11-4-0");
  assert.equal(data.winsByKnockout, 5);
  assert.equal(data.winsBySubmission, 4);
  assert.equal(data.espnId, undefined);
  assert.equal(planRecord(alternate, evidence, { ...athlete, espnId: "52" }).reason, "identity");
  assert.equal(planRecord({ ...alternate, name: "Someone Reese" }, evidence, athlete).reason, "identity");
  assert.equal(planRecord(alternate, evidence, { ...athlete, koWins: 10 }).data.winsByKnockout, undefined);
  assert.equal(dueForCheck({ ...fighter, name: "Opponent TBA" }, evidence, "all", now), false);
});

test("the stale ESPN total after a reviewed no contest is ignored until the next fight", () => {
  const who = { name: "Alibi Idiris", espnId: "5264470" };
  const card = { ...fighter, ...who, slug: "alibi-idiris", record: "10-1-0" };
  const feed = { ...who, record: "11-1-0" };
  const nc = { ...evidence, latest: new Date("2026-02-21") };
  assert.equal(planRecord(card, nc, feed).reason, "overturned");
  assert.equal(planRecord(card, { ...nc, latest: new Date("2027-04-04") }, feed).reason, "advance");
});

test("rolling checks reach every complete profile once per cycle despite unrelated recent edits", () => {
  for (const slug of [fighter.slug, "justin-gaethje", "khamzat-chimaev", "old-fighter"]) {
    const days = Array.from({ length: 28 }, (_, i) => new Date(+now + i * 86400000));
    assert.equal(days.filter(d => dueForCheck({ ...fighter, slug, updatedAt: d }, evidence, "daily", d)).length, 1);
  }
  assert.equal(dueForCheck(fighter, evidence, "event-night", now), false);
  assert.equal(dueForCheck(fighter, evidence, "event-night", june), true);
  assert.equal(dueForCheck(fighter, { ...evidence, latest: now }, "daily", now), true);
  assert.equal(dueForCheck(fighter, { ...evidence, latest: now }, "event-night", now), false);
  assert.equal(dueForCheck({ ...fighter, espnId: null }, evidence, "all", now), false);
});

test("loading incomplete history keeps the opponent's perspective and uses optimistic writes", async () => {
  const other = { name: "Justin Gaethje", slug: "justin-gaethje", id: "jg" };
  const fight = { fighterA: fighter, fighterB: other, fighterAId: "it", fighterBId: "jg", resultType: "win",
    status: "completed", winnerFighterId: "jg", event: { date: june, status: "completed", name: "UFC" } };
  const writes: unknown[] = [];
  const db = { fighter: { findMany: async () => [fighter, other],
    updateMany: async (args: unknown) => { writes.push(args); return { count: 0 }; } },
    fight: { findMany: async () => [fight, fight] } };
  const records = await loadRecords(db, now);
  assert.equal(records[0].evidence.confirmed.losses, 1);
  assert.equal(records[1].evidence.confirmed.wins, 1);
  const data = planRecord(fighter, records[0].evidence, profile).data;
  assert.equal((await applyRecord(db, fighter, data)).count, 0);
  assert.deepEqual(writes, [{ where: { id: "it", record: "17-0-0", espnId: profile.espnId, updatedAt: now }, data }]);
});
