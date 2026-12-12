import test from "node:test";
import assert from "node:assert/strict";
import { fightOutcome, winBreakdown } from "../lib/fighter-profile";
import { findRankingDivision } from "../lib/ranking-divisions";

const record = { record: "20-3-0", winsByKnockout: 15, winsBySubmission: 0, winsByDecision: 5 };

test("win distribution uses wins as denominator, keeping real zeroes", () => {
  assert.deepEqual(winBreakdown(record, "ru").map(m => m.share), [75, 0, 25]);
  assert.deepEqual(winBreakdown({ ...record, record: "20-3" }, "en").map(m => m.wins), [15, 0, 5]);
});

test("incomplete or inconsistent win statistics never generate a misleading chart", () => {
  for (const patch of [{ winsBySubmission: null }, { record: "" }, { record: "22-3" },
    { winsBySubmission: -1, winsByDecision: 6 }, { record: "0-1", winsByKnockout: 0, winsByDecision: 0 }]) {
    assert.deepEqual(winBreakdown({ ...record, ...patch }, "ru"), []);
  }
});

test("recent form distinguishes a loss, a draw, a no contest and a pending result", () => {
  assert.deepEqual(["Победа", "Поражение", "Ничья", "Несостоявшийся бой", "Результат уточняется"]
    .map(result => fightOutcome(result, "ru").mark), ["В", "П", "Н", "NC", "?"]);
  assert.equal(fightOutcome("Победа", "en").label, "Win");
  assert.equal(fightOutcome("loss", "ru").label, "Поражение");
});

test("older UFC snapshots use the same division links as current profiles", () => {
  assert.equal(findRankingDivision("Leicht")?.slug, "lightweight");
  assert.equal(findRankingDivision("Weltergewicht")?.slug, "welterweight");
  assert.equal(findRankingDivision("Frauen Fliegengewicht")?.slug, "womens-flyweight");
});
