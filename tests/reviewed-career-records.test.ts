import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

const reviewed = require("../scripts/reviewed-career-records.json");
const { isRejectedCareerRecord } = require("../scripts/fighter-record.js");
const { planRecord } = require("../scripts/sync-fighter-records.js");
const { enrichFighter, ESPN_FIGHTER_SELECT } = require("../scripts/espn-enrich.js");
const { parseUfcProfile, planUfcRecordUpdate } = require("../scripts/sync-ufc-roster.js");

const fighter = {
  id: "fixture", slug: "fixture-athlete", name: "Fixture Athlete", espnId: "456",
  record: "5-3-0", winsByKnockout: 2, winsBySubmission: 1, winsByDecision: 2,
  photoUrl: "/media/fighters/fixture.jpg"
};
const feed = { name: fighter.name, espnId: fighter.espnId, record: "6-3", koWins: 3, subWins: 2 };

test("проверенные рекорды согласованы с запретами на повторный импорт", () => {
  const { normalizeRecord } = require("../scripts/fighter-record.js");
  assert.equal(new Date(reviewed.reviewedThrough).toISOString().slice(0, 10), reviewed.reviewedThrough);
  for (const slug of Object.keys(reviewed.fighters)) {
    const { record, rejected } = reviewed.fighters[slug];
    assert.ok(record && record !== "0-0-0" && normalizeRecord(record) === record, slug);
    assert.ok(rejected.length && new Set(rejected).size === rejected.length, slug);
    assert.equal(isRejectedCareerRecord({ slug, record }, record), false, slug);
    for (const value of rejected) {
      assert.equal(normalizeRecord(value), value, slug);
      assert.equal(isRejectedCareerRecord({ slug, record }, value), true, slug);
    }
  }
});

function fixture(t: TestContext) {
  // Изолированный пример без зависимости от состава текущей сверки.
  reviewed.fighters[fighter.slug] = { record: "5-3-0", rejected: ["6-3-0", "5-4-0"] };
  t.after(() => { delete reviewed.fighters[fighter.slug]; });
  const nextDay = Date.parse(reviewed.reviewedThrough + "T00:00:00Z") + 86_400_000;
  t.mock.timers.enable({ apis: ["Date"], now: nextDay + 3600_000 });
  return {
    lastSecond: new Date(nextDay - 1),
    fight: { date: new Date(nextDay), eventName: "UFC", opponentName: "Another Fighter", result: "Победа" }
  };
}

test("защита действует только для проверенной пары рекордов до нового боя", t => {
  const { lastSecond, fight } = fixture(t);
  const evidence = { confirmed: { wins: 1, losses: 0, draws: 0 }, latest: lastSecond };
  assert.deepEqual(planRecord(fighter, evidence, feed), { reason: "rejected" });
  assert.equal(planRecord(fighter, { ...evidence, latest: fight.date }, feed).reason, "advance");
  assert.equal(isRejectedCareerRecord(fighter, "5–4 (W-L-D)"), true);
  assert.equal(isRejectedCareerRecord({ ...fighter, slug: "other" }, feed.record), false);
  assert.equal(isRejectedCareerRecord({ ...fighter, record: "4-3" }, feed.record), false);
  assert.equal(isRejectedCareerRecord(fighter, "7-3"), false);
  for (const row of [
    { ...fight, date: lastSecond }, { ...fight, date: new Date(Date.now() + 1000) },
    { ...fight, eventName: "The Ultimate Fighter 31 Semifinal" },
    { ...fight, result: "Отменён" }, { ...fight, opponentName: "TBA" }
  ]) {
    assert.equal(isRejectedCareerRecord({ ...fighter, recentFights: [row] }, feed.record), true);
  }
});

test("ростер ESPN сохраняет независимые поля, пропуская рекорд и разбивку побед", async t => {
  const { fight } = fixture(t);
  const athlete = {
    id: fighter.espnId, displayName: fighter.name, age: 35, statsSummary: { statistics: [
      { type: "wins-losses-draws", displayValue: feed.record },
      { type: "tkos-tkolosses", displayValue: "3-1" },
      { type: "submissions-submissionLosses", displayValue: "2-1" }
    ] }
  };
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ athlete })));
  const update = t.mock.fn(async (_input: { data: unknown }) => ({}));
  const db = { fighter: { update } };
  await enrichFighter(db, fighter, fighter.espnId, false);
  assert.deepEqual(update.mock.calls[0]?.arguments[0].data, { espnId: fighter.espnId, age: 35 });
  for (const field of Object.keys(fight)) assert.equal(ESPN_FIGHTER_SELECT.recentFights.select[field], true);
  await enrichFighter(db, { ...fighter, recentFights: [fight] }, fighter.espnId, false);
  assert.deepEqual(update.mock.calls[1]?.arguments[0].data, {
    espnId: fighter.espnId, age: 35, record: "6-3-0", winsByKnockout: 3, winsBySubmission: 2
  });
});

test("импорт UFC исключает отвергнутые цифры из статистики и биографии", t => {
  const { fight } = fixture(t);
  const html = '<h1 class="hero-profile__name">Fixture Athlete</h1>' +
    '<p class="hero-profile__division-body">6-3-0 (W-L-D)</p>' +
    '<p class="hero-profile__stat-numb">3</p><p class="hero-profile__stat-text">Wins by Knockout</p>' +
    '<p class="hero-profile__stat-numb">2</p><p class="hero-profile__stat-text">Wins by Submission</p>';
  const blocked = parseUfcProfile(html, fighter.slug, fighter);
  assert.equal(blocked.record, fighter.record);
  assert.equal(blocked.winsByKnockout, undefined);
  assert.equal(blocked.winsBySubmission, undefined);
  assert.doesNotMatch(blocked.bio + blocked.bioEn, /6-3-0|3 побед нокаутом/);
  assert.deepEqual(planUfcRecordUpdate(fighter, feed.record).data, {});
  const later = { ...fighter, recentFights: [fight] };
  const next = parseUfcProfile(html, fighter.slug, later);
  assert.equal(next.winsByKnockout, 3);
  assert.equal(next.winsBySubmission, 2);
  assert.deepEqual(planUfcRecordUpdate(later, next.record).data, { record: "6-3-0" });
});
