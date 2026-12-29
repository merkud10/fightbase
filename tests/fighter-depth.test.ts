import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FighterLastFight, buildFighterStatRows } from "../components/fighter-next-fight";
import { FighterStories } from "../components/fighter-stories";
import { fighterMentionExcerpt, prioritizeStories } from "../lib/fighter-stories";

(globalThis as { React?: typeof React }).React = React;

const fighter = { slug: "cedric-doumbe", name: "Cedric Doumbe", nameRu: "Седрик Думбе" };
const latest = {
  locale: "ru" as const, opponent: "Илия Топурия", date: "15.06.2026", method: "KO/TKO",
  round: 4, time: "5:00", outcome: { tone: "win", label: "Победа" }, eventSlug: "ufc-example",
  historyId: "123", predictionSlug: "fighter-vs-fighter", pairSlug: "ilia-topuria-vs-justin-gaethje"
};
const card = (values: Partial<React.ComponentProps<typeof FighterLastFight>>) =>
  renderToStaticMarkup(React.createElement(FighterLastFight, { ...latest, ...values }));

test("latest fight includes outcome, method and real destinations, without a fabricated breakdown", () => {
  const html = card({});
  assert.match(html, /Илия Топурия/);
  assert.match(html, /Победа/);
  assert.match(html, /KO\/TKO · раунд 4 · 5:00/);
  assert.match(html, /href="\/ru\/compare\/ilia-topuria-vs-justin-gaethje"/);
  assert.match(html, /href="\/ru\/events\/ufc-example"/);
  assert.match(html, /href="\/ru\/predictions\/ufc-example\/fighter-vs-fighter"/);
  assert.doesNotMatch(card({ predictionSlug: "fighter-vs-tba" }), /predictions/);
  const fallback = card({ pairSlug: undefined, eventSlug: null, time: null, round: null });
  assert.doesNotMatch(fallback, /\/compare\/|\/events\/|\/predictions\/|null|undefined/);
  assert.match(fallback, /href="#bout-123"/);
});

test("sparse profiles suppress empty imports, not individual zeroes alongside recorded statistics", () => {
  const zeros = {
    sigStrikesLandedPerMin: null, strikeAccuracy: 0, sigStrikesAbsorbedPerMin: null, strikeDefense: null,
    takedownAveragePer15: 0, takedownAccuracy: null, takedownDefense: null, submissionAveragePer15: null,
    winsByKnockout: 0, winsBySubmission: 0, winsByDecision: 0, averageFightTime: "00:00"
  };
  assert.deepEqual(buildFighterStatRows(zeros, "ru"), []);
  const rows = buildFighterStatRows({ ...zeros, strikeDefense: 41 }, "ru");
  assert.ok(rows.some(row => row.value === "41%"));
  assert.ok(rows.some(row => row.value === 0));
  assert.ok(!rows.some(row => row.value === "00:00"));
});

test("a recent headline gets priority over a passing mention, and the original list stays in order", () => {
  const stories = [
    { title: "Тренировка", excerpt: "В зале был Седрик Думбе.", publishedAt: new Date("2026-12-27") },
    { title: "Интервью с Седриком Думбе", excerpt: "", publishedAt: new Date("2026-12-23") },
    { title: "Седрик Думбе в гостях", excerpt: "", publishedAt: new Date("2025-01-01") }
  ];
  assert.deepEqual(prioritizeStories(fighter, stories), [stories[1], stories[0], stories[2]]);
  assert.equal(stories[0]?.title, "Тренировка");
});

test("digest teaser includes the actual sentence naming the fighter and links to the right section", () => {
  const quote = "Тренер поделился планами Седрика Думбе.";
  const context = fighterMentionExcerpt(fighter, ["Другая тема.", "Итоги вечера. " + quote + " Остальные бои."]);
  assert.equal(context, quote);
  assert.equal(fighterMentionExcerpt(fighter, ["Думбе.", "Другой боец."]), null);
  const long = fighterMentionExcerpt(fighter, ["Слово ".repeat(120) + "Седрик Думбе " + "слово ".repeat(120)])!;
  assert.ok(long.length <= 180 && long.includes("Седрик Думбе"));
  const html = renderToStaticMarkup(React.createElement(FighterStories, { locale: "ru", stories: [
    { id: "1", slug: "evening", category: "analysis", coverImageUrl: "/logo.png",
      title: "Итоги вечера", excerpt: "", publishedAt: new Date("2026-12-21"), context }
  ] }));
  assert.match(html, /href="\/ru\/analysis\/evening"/);
  assert.ok(html.includes(quote) && html.includes("Итоги вечера"));
});
