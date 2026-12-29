import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  articleFollowupTarget, selectArticleFollowup, type FollowupArticle, type FollowupFight
} from "../lib/article-followup";

const now = new Date("2026-12-29T12:00Z");
const hero = { id: "a", slug: "ivan-gnizditskiy", name: "Ivan Gnizditskiy", nameRu: "Иван Гниздицкий" };
const rival = { id: "b", slug: "john-test", name: "John Test", nameRu: "Джон Тест" };
const third = { id: "c", slug: "sam-example", name: "Sam Example", nameRu: "Сэм Пример" };
const article: FollowupArticle = {
  title: "Непобеждённый финишер Иван Гнездицкий подписал контракт с UFC после срыва выступления в Претендентской серии",
  publishedAt: new Date("2026-10-10T09:00Z"),
  event: null,
  fighterMap: [{ fighter: rival }, { fighter: hero }]
};
const event = {
  id: "e", date: new Date("2026-11-07T00:00Z"), name: "UFC Fight Night: Test", slug: "ufc-new-slug", status: "completed"
};
const fight: FollowupFight = {
  slug: "john-test-vs-ivan-gnizditskiy", status: "completed", resultType: "win",
  fighterA: rival, fighterB: hero, event, winnerFighterId: rival.id,
  method: "Submission", resultRound: 2, predictionSnapshot: { eventId: event.id }
};
const target = articleFollowupTarget(article, now)!;
const pick = (changes: Partial<FollowupFight>) => selectArticleFollowup(target, [{ ...fight, ...changes }]);

test("the full name in the headline, including the verified spelling, outranks incidental article mentions", () => {
  assert.equal(target.fighterId, hero.id);
  assert.equal(target.opponentId, undefined);
  assert.equal(selectArticleFollowup(target, [{ ...fight, fighterB: third }]), null);
  assert.equal(articleFollowupTarget({ ...article, title: "Гнездицкий подписал контракт" }, now), null);
  assert.equal(articleFollowupTarget({ ...article, fighterMap: [] }, now), null);
  const duplicate = { ...hero, id: "duplicate", slug: "ivan-duplicate", nameRu: "Иван Гнездицкий" };
  assert.equal(articleFollowupTarget({ ...article, fighterMap: [...article.fighterMap, { fighter: duplicate }] }, now), null);
  assert.equal(articleFollowupTarget({
    ...article, title: "John Test, Sam Example, Ivan Gnizditskiy", fighterMap: [...article.fighterMap, { fighter: third }]
  }, now), null);
});

test("announced pair and event must both match, including reversed corners", () => {
  const pair = articleFollowupTarget({ ...article, title: "Джон Тест — Иван Гнездицкий", event }, now)!;
  assert.equal(selectArticleFollowup(pair, [{ ...fight, fighterA: hero, fighterB: rival }])?.winner?.id, rival.id);
  assert.equal(selectArticleFollowup(pair, [{ ...fight, fighterB: third }]), null);
  assert.equal(selectArticleFollowup(pair, [{ ...fight, event: { ...event, id: "different" } }]), null);
  assert.equal(articleFollowupTarget({ ...article, event: { ...event, date: new Date("2027-01-05") } }, now), null);
});

test("use the first unambiguous fight after the Moscow publication day, outside the two-week picks window", () => {
  const late = { ...fight, event: { ...event, date: new Date("2026-12-10") } };
  const old = { ...fight, event: { ...event, date: new Date("2026-10-01") } };
  assert.equal(selectArticleFollowup(target, [late, old, fight])?.fight, fight);
  assert.equal(selectArticleFollowup(target, [fight, { ...fight, winnerFighterId: hero.id }]), null);
  const midnight = articleFollowupTarget({ ...article, publishedAt: new Date("2026-11-06T22:30Z") }, now)!;
  assert.equal(selectArticleFollowup(midnight, [fight]), null);
  assert.equal(articleFollowupTarget({ ...article, publishedAt: now }, now), null);
});

test("suppress future, cancelled, incomplete and inconsistent results", () => {
  for (const changes of [
    { event: { ...event, date: new Date("2027-01-01") } }, { event: { ...event, status: "live" } },
    { status: "scheduled" }, { status: "cancelled" }, { resultType: null },
    { winnerFighterId: null }, { winnerFighterId: third.id }, { resultType: "draw" },
    { resultType: "no_contest", winnerFighterId: null }, { fighterA: hero },
    { fighterA: { ...rival, slug: "opponent-tba" } }, { slug: "opponent-tba-vs-tbd" }
  ]) assert.equal(pick(changes), null);
  assert.equal(pick({ resultType: "draw", winnerFighterId: null })?.winner, null);
});

test("link only to the current card if the prediction page is missing, removed or attached to another event", () => {
  assert.equal(pick({})?.resultPath, "/predictions/ufc-new-slug/john-test-vs-ivan-gnizditskiy");
  assert.equal(pick({ slug: null })?.resultPath, "/events/ufc-new-slug");
  assert.equal(pick({ predictionSnapshot: null })?.resultPath, "/events/ufc-new-slug");
  assert.equal(pick({ predictionSnapshot: { eventId: "old" } })?.resultPath, "/events/ufc-new-slug");
});

test("a recap dated just before the event does not present the same result as a later development", async () => {
  (globalThis as { React?: typeof React }).React = React;
  const { ArticleFollowup } = await import("../components/article-followup");
  function render(date: string, tag: string) {
    const source = { ...article, publishedAt: new Date(date), tagMap: [{ tag: { slug: tag } }] };
    const followup = selectArticleFollowup(articleFollowupTarget(source, now)!, [fight])!;
    return renderToStaticMarkup(React.createElement(ArticleFollowup, { locale: "ru", followup }));
  }
  for (const html of [render("2026-11-06", "news"), render("2026-11-05", "results"), render("2026-11-04", "post-fight")]) {
    assert.match(html, /Результат боя/);
    assert.doesNotMatch(html, /Что произошло дальше/);
    assert.match(html, /Итог и разбор боя/);
  }
  assert.match(render("2026-11-05", "preview"), /Что произошло дальше/);
  assert.match(render("2026-10-10", "results"), /Что произошло дальше/);
});

test("the insert names the pair, result and date without inventing a debut", async () => {
  (globalThis as { React?: typeof React }).React = React;
  const { ArticleFollowup } = await import("../components/article-followup");
  const render = (changes: Partial<FollowupFight>) =>
    renderToStaticMarkup(React.createElement(ArticleFollowup, { locale: "ru", followup: pick(changes)! }));
  const html = render({});
  assert.match(html, /Что произошло дальше/);
  assert.match(html, /7 ноября 2026/);
  assert.match(html, /Победитель — Джон Тест/);
  assert.match(html, /раунд 2/);
  assert.match(html, /href="\/ru\/fighters\/ivan-gnizditskiy"[^>]*>Иван Гниздицкий</);
  assert.match(html, /href="\/ru\/fighters\/john-test"/);
  assert.match(html, /href="\/ru\/predictions\/ufc-new-slug\/john-test-vs-ivan-gnizditskiy"/);
  assert.doesNotMatch(html, /дебют/i);
  const archived = render({ predictionSnapshot: null, resultType: "draw", winnerFighterId: null, method: null });
  assert.match(archived, /Ничья/);
  assert.match(archived, /href="\/ru\/events\/ufc-new-slug"/);
  assert.doesNotMatch(archived, /Победитель|\/predictions\//);
});
