import assert from "node:assert/strict";
import test from "node:test";

const { buildRecordEvidence } = require("../scripts/fighter-record-history.js");

const now = new Date("2026-12-10T12:00:00Z");
const self = { id: "a", name: "Alpha One", slug: "alpha-one" };
const other = { id: "b", name: "Béta Two", slug: "beta-two" };
const zero = { wins: 0, losses: 0, draws: 0 };
const empty = { confirmed: zero, history: zero, conflicts: 0, latest: null, latestCard: null };

function card(day: string, winner: string | null = "b", resultType = "win") {
  return {
    fighterAId: self.id, fighterBId: other.id, fighterA: self, fighterB: other,
    status: "completed", winnerFighterId: winner, resultType,
    event: { date: new Date(day), status: "completed", name: "UFC Fight Night" }
  };
}

function row(day: string, result: string, opponentName = "Beta Two", eventName = "UFC") {
  return { date: new Date(day), result, opponentName, eventName };
}

test("confirmed results are from the fighter's perspective and supplement partial profile history", () => {
  const loss = card("2026-12-01");
  const win = card("2026-04-04", "a");
  const draw = card("2026-03-01", null, "draw");
  const fighter = { ...self, recentFights: [row("2025-01-01", "Победа"), row("2025-02-01", "Ничья")] };
  assert.deepEqual(buildRecordEvidence(fighter, [win, draw, loss], now), {
    confirmed: { wins: 1, losses: 1, draws: 1 },
    history: { wins: 2, losses: 1, draws: 2 },
    latest: loss.event.date,
    latestCard: loss.event.date,
    conflicts: 0
  });
  assert.deepEqual(buildRecordEvidence(other, [loss], now).confirmed, { ...zero, wins: 1 });
  assert.deepEqual(buildRecordEvidence(self, [], now), empty);
});

test("reimports and reversed corners are idempotent, including both edges of the two-day UTC window", () => {
  const fight = card("2026-12-04");
  const swapped = { ...fight, fighterAId: "b", fighterBId: "a", fighterA: other, fighterB: self };
  const recentFights = [
    row("2026-12-02", "L", "Two"),
    row("2026-12-06T23:59:59Z", "Поражение", "Two Beta"),
    row("2026-12-04", "loss", "B. Two")
  ];
  const loss = { ...zero, losses: 1 };
  const expected = { confirmed: loss, history: loss, latest: fight.event.date, latestCard: fight.event.date, conflicts: 0 };
  assert.deepEqual(buildRecordEvidence({ ...self, recentFights }, [fight, swapped, fight], now), expected);
  assert.deepEqual(buildRecordEvidence({ ...self, recentFights: [...recentFights].reverse() }, [swapped, fight], now), expected);
});

test("profile aliases on close dates count once, rematches on other dates count separately", () => {
  const recentFights = [
    row("2026-01-10", "Победа", "Two"), row("2026-01-11", "W", "Another Spelling"),
    row("2026-01-12", "Win"), row("2026-06-01", "Поражение"), row("2026-06-01", "L")
  ];
  assert.deepEqual(buildRecordEvidence({ ...self, recentFights }, [], now), {
    confirmed: zero, history: { ...zero, wins: 1, losses: 1 }, conflicts: 0, latest: new Date("2026-06-01"), latestCard: null
  });
});

test("an overturned result beats the old profile even when the new result is NC", () => {
  const fighter = { ...self, recentFights: [row("2026-10-01", "Победа"), row("2026-10-02", "W", "Two")] };
  for (const [fight, counts] of [
    [card("2026-10-01"), { ...zero, losses: 1 }],
    [card("2026-10-01", null, "draw"), { ...zero, draws: 1 }],
    [card("2026-10-01", null, "no_contest"), zero]
  ] as const) {
    assert.deepEqual(buildRecordEvidence(fighter, [fight], now), {
      confirmed: counts, history: counts, conflicts: 1, latest: fight.event.date, latestCard: fight.event.date
    });
  }
  for (const result of ["NC", "Несостоявшийся бой", "No Contest", "no_contest", "N/C"]) {
    const recentFights = [row("2026-10-02", result)];
    assert.deepEqual(buildRecordEvidence({ ...self, recentFights }, [], now), { ...empty, latest: new Date("2026-10-02") });
  }
});

test("conflicting outcomes within one source do not create a record", () => {
  const recentFights = [row("2025-12-01", "L"), row("2025-12-01", "W")];
  const cards = [card("2026-01-01", "a"), card("2026-01-01", "b")];
  assert.deepEqual(buildRecordEvidence({ ...self, recentFights }, cards, now), { ...empty, conflicts: 2 });
});

test("invalid dates, scheduled bouts, false opponents and contradictory winners are ignored", () => {
  const fight = card("2026-05-01");
  const cards = [
    null, {}, card("bad"), card("2026-12-10T12:00:00.001Z"), card("2026-06-01", null),
    card("2026-06-01", "third"), card("2026-06-01", "b", "draw"), card("2026-06-01", "b", "no_contest"),
    card("2026-06-01", "a", "unknown"), { ...fight, status: "scheduled" },
    { ...fight, event: { ...fight.event, status: "upcoming" } }, { ...fight, event: null },
    { ...fight, fighterAId: "c" }, { ...fight, fighterBId: "a", winnerFighterId: "a" },
    { ...fight, fighterB: null }, { ...fight, fighterB: self },
    { ...fight, fighterB: { ...other, slug: "opponent-tba" } }, { ...fight, fighterB: { ...other, name: "Opponent TBD" } }
  ];
  const recentFights = [
    null, {}, row("bad", "Победа"), row("2030-01-01", "L"), row("2026-02-01", "Результат уточняется"),
    row("2026-01-01", "Победа", "Соперник не указан"), row("2026-03-01", "L", "One Alpha"), row("2026-04-01", "W", "TBA")
  ];
  assert.deepEqual(buildRecordEvidence({ ...self, recentFights }, cards, now), empty);
  assert.deepEqual(buildRecordEvidence(null, [fight], now), empty);
  const live = { ...fight, event: { ...fight.event, status: "live" } };
  assert.deepEqual(buildRecordEvidence(self, [live], now).confirmed, { ...zero, losses: 1 });
});

test("TUF season bouts are exhibitions, finals, DWCS and other professional fights count", () => {
  const fight = card("2026-07-01");
  const tuf = { ...fight, event: { ...fight.event, name: "The Ultimate Fighter Season 32" } };
  const recentFights = [
    row("2026-01-01", "L", "Two", "The Ultimate Fighter: Season 31"),
    row("2026-02-01", "L", "Two", "TUF 30 Semi-Finals"),
    row("2026-03-01", "W", "Two", "The Ultimate Fighter 29 Finale"),
    row("2026-04-01", "W", "Two", "TUF Season 30 Final"),
    row("2026-05-01", "Победа", "Two", "Dana White's Contender Series: Season 10"),
    row("2026-06-01", "Ничья", "Two", "DWCS 2026"),
    row("2026-08-01", "L", "Two", "The Ultimate Fighter 32: Team Grasso vs Team Shevchenko"),
    row("2026-09-01", "L", "Two", "Выставочный бой")
  ];
  assert.deepEqual(buildRecordEvidence({ ...self, recentFights }, [tuf], now), {
    confirmed: zero, history: { ...zero, wins: 3, draws: 1 }, latest: new Date("2026-06-01"), latestCard: null, conflicts: 0
  });
});
