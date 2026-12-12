import assert from "node:assert/strict";
import test from "node:test";
import { boutSeo, shortEventName } from "../lib/bout-seo";
import { currentRun } from "../lib/fighter-profile";

const bout = {
  fighterA: { name: "Charles Oliveira", nameRu: "Чарльз Оливейра" },
  fighterB: { name: "Diego Lopes", nameRu: "Диего Лопес" },
  fighterAId: "a", fighterBId: "b", status: "scheduled",
  resultType: null, winnerFighterId: null,
  event: { name: "UFC 335: Oliveira vs. Lopes", date: new Date("2026-12-13T00:00:00Z") }
};

test("prediction names use the card without duplicating its main event", () => {
  assert.equal(boutSeo(bout).titleTag, "Оливейра — Лопес: прогноз на бой UFC 335, 13 декабря");
  assert.equal(shortEventName("UFC Fight Night: A vs B"), "UFC Fight Night");
});

test("result requires a confirmed outcome independent of the pick", () => {
  const ended = { ...bout, status: "completed", resultType: "win", winnerFighterId: "b" };
  assert.match(boutSeo(ended).titleTag, /результат боя UFC 335, 13 декабря 2026/);
  assert.match(boutSeo(ended).metaDescription, /Победа — Диего Лопес/);
  assert.match(boutSeo({ ...ended, resultType: "draw" }).metaDescription, /Ничья/);
  assert.match(boutSeo({ ...ended, resultType: "no_contest" }).metaDescription, /несостоявшимся/);
  assert.match(boutSeo({ ...ended, winnerFighterId: "other" }).titleTag, /прогноз/);
});

test("streaks stop at a draw, NC or unknown result", () => {
  const history = (...results: string[]) => currentRun(results.map(result => ({ result })));
  assert.deepEqual(history("Вин", "win"), null);
  assert.deepEqual(history("Победа", "W", "NC", "W"), { tone: "win", count: 2 });
  assert.deepEqual(history("L", "loss", "draw", "L"), { tone: "loss", count: 2 });
  assert.equal(history("W", "?", "W"), null);
});
