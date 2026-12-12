import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { boutCount, homePredictionPath, timeUntilCard } from "../lib/home-card";

const bout = {
  slug: "oliveira-vs-lopes",
  fighterA: { slug: "oliveira" },
  fighterB: { slug: "lopes" },
  predictionSnapshot: {}
};

test("home card links only to available predictions with named opponents", () => {
  assert.equal(homePredictionPath("ufc-335", bout), "/predictions/ufc-335/oliveira-vs-lopes");
  assert.equal(homePredictionPath("ufc-335", { ...bout, slug: null }), null);
  assert.equal(homePredictionPath("ufc-335", { ...bout, predictionSnapshot: null }), null);
  assert.equal(homePredictionPath("ufc-335", { ...bout, fighterB: { slug: "opponent-tba" } }), null);
  assert.equal(homePredictionPath("ufc-335", { ...bout, slug: "oliveira-vs-tbd" }), null);
});

test("countdown keeps full hours and stops at start, even after a suspended tab wakes", () => {
  assert.equal(timeUntilCard(90_061_000, 0), "25 : 01 : 01");
  assert.equal(timeUntilCard(90_061_000, 90_060_999), "00 : 00 : 01");
  assert.equal(timeUntilCard(10, 10), null);
  assert.equal(timeUntilCard(10, 1000), null);
  assert.equal(timeUntilCard(NaN, 0), null);
});

test("card count uses Russian and English plurals", () => {
  assert.deepEqual([1, 3, 11, 13, 21].map(n => boutCount(n, "ru")), ["1 бой", "3 боя", "11 боёв", "13 боёв", "21 бой"]);
  assert.equal(boutCount(1, "en"), "1 fight");
});

test("the poster shows all bouts in the count, three previews, and a fallback for missing photos", async () => {
  (globalThis as { React?: typeof React }).React = React;
  const { HomePoster } = await import("../components/home-poster");
  const event = {
    name: "UFC 335: Oliveira vs Lopes", slug: "ufc-335",
    date: new Date("2026-12-12"), mainCardAt: new Date("2026-12-12T23:00:00Z"),
    city: "Las Vegas", venue: "", fights: Array.from({ length: 13 }, (_, i) => ({
      ...bout, id: String(i), isMainEvent: !i, weightClass: "Lightweight",
      fighterA: { id: "a", slug: "oliveira", name: "Чарльз Оливейра" },
      fighterB: { id: "b", slug: "lopes", name: "Диего Лопес" }
    }))
  };
  type EventData = React.ComponentProps<typeof HomePoster>["event"];
  const render = () => renderToStaticMarkup(React.createElement(HomePoster, { locale: "ru", event: event as unknown as EventData }));
  const html = render();
  assert.match(html, /Весь кард · 13 боёв/);
  assert.equal(html.match(/class="poster-bout"/g)?.length, 3);
  assert.match(html, /13 декабря/);
  assert.match(html, /02:00 МСК/);
  assert.match(html, /ЧО<\/span>/);
  assert.match(html, /href="\/ru\/predictions\/ufc-335\/oliveira-vs-lopes"/);
  event.fights.length = 0;
  assert.equal(render(), "");
});
