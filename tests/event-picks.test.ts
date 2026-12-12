import test from "node:test";
import assert from "node:assert/strict";

import { modelChance, describeFightPick, isPickPending, pickPendingText, summarizeEventPicks } from "../lib/event-picks";

function fight(overrides: Record<string, unknown>) {
  return {
    status: "scheduled",
    resultType: null,
    winnerFighterId: null,
    fighterAId: "a",
    fighterBId: "b",
    fighterA: { id: "a" },
    fighterB: { id: "b" },
    predictionSnapshot: { aiPickFighterId: "a", percentA: 60, percentB: 40 },
    ...overrides
  };
}

test("summarizeEventPicks counts picks, judged fights, hits and called upsets", () => {
  const summary = summarizeEventPicks([
    fight({}),
    fight({ predictionSnapshot: null }),
    fight({ status: "completed", resultType: "win", winnerFighterId: "a" }),
    fight({ status: "completed", resultType: "win", winnerFighterId: "b", predictionSnapshot: { aiPickFighterId: "b", percentA: 70, percentB: 30 } }),
    fight({ status: "completed", resultType: "win", winnerFighterId: "b" }),
    fight({ status: "completed", resultType: "no_contest", winnerFighterId: null })
  ]);
  assert.deepEqual(summary, { fights: 6, withPicks: 5, judged: 3, correct: 2, upsets: 1 });
});

test("describeFightPick returns side, percent and verdict, or null without a pick", () => {
  assert.deepEqual(describeFightPick(fight({})), { side: "A", percent: 60, verdict: "pending" });
  assert.deepEqual(describeFightPick(fight({ status: "completed", resultType: "win", winnerFighterId: "b" })), { side: "A", percent: 60, verdict: "wrong" });
  assert.equal(describeFightPick(fight({ predictionSnapshot: null })), null);
  assert.equal(describeFightPick(fight({ predictionSnapshot: { aiPickFighterId: "zzz", percentA: 50, percentB: 50 } })), null);
});

test("a scheduled fight without a model pick says the pick comes 2–3 days before", () => {
  assert.equal(isPickPending({ status: "scheduled", predictionSnapshot: null }), true);
  assert.equal(isPickPending({ status: "scheduled", predictionSnapshot: { aiPickFighterId: null } }), true);
  assert.equal(isPickPending({ status: "scheduled", predictionSnapshot: { aiPickFighterId: "a" } }), false);
  // После боя «появится за 2–3 дня» уже неправда.
  assert.equal(isPickPending({ status: "completed", predictionSnapshot: { aiPickFighterId: null } }), false);
  assert.equal(pickPendingText("ru"), "Прогноз ИИ-модели FightBase появится за 2–3 дня до боя.");
  assert.equal(pickPendingText("ru", "short"), "пик — за 2–3 дня до боя");
});

test("model chance uses the selected side and never substitutes odds for missing data", () => {
  assert.equal(modelChance(63, "A"), 63);
  assert.equal(modelChance(63, "B"), 37);
  assert.equal(modelChance(0, "A"), 0);
  for (const value of [null, undefined, NaN, -1, 101]) assert.equal(modelChance(value, "B"), null);
});
