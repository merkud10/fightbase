import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildPairSlug } from "../lib/compare-pairs";
import { buildFighterPeers, planFighterPeers, type FighterPeersInput } from "../lib/fighter-peers";

function group(title = "Лёгкий вес", prefix = "light") {
  const person = (rank: number) => ({ name: `Athlete ${rank}`, officialSlug: `official-${prefix}-${rank}` });
  return {
    title,
    champion: { ...person(0), imageUrl: null },
    rows: Array.from({ length: 15 }, (_, i) => ({ ...person(i + 1), rank: i + 1, badge: null }))
  };
}

function profile(slug: string, weightClass = "Lightweight") {
  return { slug, weightClass, name: "Fighter " + slug, nameRu: null, photoUrl: null, record: "20-2-0" };
}

const roster = Array.from({ length: 16 }, (_, i) => profile("light-" + i));
const source = {
  groups: [group("Men's Pound-for-Pound", "overall"), group()],
  resolveSlug: (slug: string) => slug.replace(/^official-/, ""),
  pairs: []
};
const input: FighterPeersInput = {
  fighter: { slug: "light-7", weightClass: "Lightweight" },
  ranking: { division: "Lightweight", rank: 7, champion: false },
  profileRecentFights: []
};
function pair(slugB: string) {
  const slugA = input.fighter.slug;
  return {
    slugA, slugB, pairSlug: buildPairSlug(slugA, slugB), weightClass: "Lightweight",
    hasFight: false, isScheduled: false, rankDepth: 7
  };
}

test("ranking keeps the current fighter and real positions in the middle and at both edges", () => {
  for (const [rank, first] of [[0, 0], [1, 0], [7, 5], [15, 11]] as const) {
    const plan = planFighterPeers({
      ...input, fighter: roster[rank]!, ranking: { division: "Lightweight", rank, champion: rank === 0 }
    }, source);
    const { ranked } = buildFighterPeers(plan, roster);
    assert.deepEqual(ranked.map(row => row.rank), [first, first + 1, first + 2, first + 3, first + 4]);
    assert.deepEqual(ranked.filter(row => row.current).map(row => row.slug), ["light-" + rank]);
  }
});

test("unranked fighters see division leaders, never invented positions or arbitrary comparisons", () => {
  const plan = planFighterPeers({ ...input, fighter: profile("newcomer"), ranking: null }, source);
  const peers = buildFighterPeers(plan, roster.filter(row => row.slug !== "light-3"));
  assert.deepEqual(peers.ranked.map(row => row.rank), [0, 1, 2, 4, 5]);
  assert.equal(peers.ranked.some(row => row.current), false);
  assert.deepEqual(peers.comparisons, []);
});

test("upcoming and latest opponents take priority over curated contenders, deduplicate rematches and use canonical URLs", () => {
  const pairs = ["light-9", "light-0", "light-5", "light-6"].map(pair);
  const plan = planFighterPeers({
    ...input,
    nextOpponentSlug: "zulu",
    profileRecentFights: [{ opponentSlug: "alpha", result: "Победа" }]
  }, { ...source, pairs });
  const peers = buildFighterPeers(plan, [...roster, profile("zulu"), profile("alpha")]);
  assert.deepEqual(peers.comparisons.map(item => [item.pairSlug, item.reason]), [
    ["light-7-vs-zulu", "next"], ["alpha-vs-light-7", "last"], ["light-0-vs-light-7", "champion"]
  ]);
  const rematch = planFighterPeers({
    ...input, nextOpponentSlug: "light-5", profileRecentFights: [{ opponentSlug: "light-5", result: "W" }]
  }, { ...source, pairs });
  assert.deepEqual(buildFighterPeers(rematch, roster).comparisons.map(item => item.slug), ["light-5", "light-0", "light-6"]);
});

test("ranking slugs keep the champion and contenders available when their Russian spellings differ", () => {
  const champion = { ...profile("justin-gaethje"), nameRu: "Джастин Гэтжи" };
  const first = profile("ilia-topuria");
  const second = profile("arman-tsarukyan");
  const contenders = [first, second, profile("diego-lopes")];
  const fighters = [champion, ...contenders];
  const lightweight = group("Легкий вес");
  lightweight.champion = { name: "Джастин Гейджи", officialSlug: champion.slug, imageUrl: null };
  lightweight.rows = contenders.map((item, index) => ({
    rank: index + 1, name: item.name, officialSlug: item.slug, badge: null
  }));
  const snapshot = { groups: [lightweight], resolveSlug: (slug: string) => slug, pairs: [] };
  const plan = planFighterPeers({
    fighter: champion, ranking: { division: "Легкий вес", rank: 0, champion: true },
    profileRecentFights: [{ opponentSlug: first.slug, result: "Победа" }]
  }, snapshot);
  assert.deepEqual(buildFighterPeers(plan, fighters).comparisons.map(item => item.slug), contenders.map(item => item.slug));
  const contender = planFighterPeers({ ...input, fighter: second, ranking: { division: "Легкий вес", rank: 2, champion: false } }, snapshot);
  assert.equal(buildFighterPeers(contender, fighters).comparisons[0]?.pairSlug, "arman-tsarukyan-vs-justin-gaethje");
  assert.equal(buildFighterPeers(contender, contenders).comparisons.some(item => item.reason === "champion"), false);
});

test("women's division is resolved by the official snapshot, with no cross-gender fallback", () => {
  const plan = planFighterPeers({
    ...input, fighter: profile("female-1", "Flyweight"), ranking: { division: "Women's Flyweight", rank: 1, champion: false },
    nextOpponentSlug: "male-7"
  }, { ...source, groups: [group("Flyweight", "male"), group("Frauen Fliegengewicht", "female")] });
  const peers = buildFighterPeers(plan, [
    profile("male-7", "Flyweight"), profile("female-0", "Women's Flyweight"), profile("female-1", "Women's Flyweight")
  ]);
  assert.equal(peers.division?.slug, "womens-flyweight");
  assert.deepEqual(peers.ranked.map(row => row.slug), ["female-0", "female-1"]);
  assert.deepEqual(peers.comparisons, []);
});

test("missing profiles, unresolved opponents, unknown results and self-links do not produce empty cards", () => {
  for (const slug of [null, "null", "opponent-tba", "tbd", "light-7", "", "missing"]) {
    const plan = planFighterPeers({
      fighter: profile("light-7", "Pound-for-Pound"), ranking: null, nextOpponentSlug: slug,
      profileRecentFights: [{ opponentSlug: "light-1", result: "Результат уточняется" }]
    }, source);
    assert.deepEqual(buildFighterPeers(plan, roster), { division: null, ranked: [], comparisons: [] });
  }
  const unresolved = planFighterPeers(input, { ...source, resolveSlug: () => null });
  assert.deepEqual(unresolved.ranked, []);
  const placeholder = planFighterPeers({ ...input, fighter: profile("opponent-tba"), nextOpponentSlug: "alpha" }, source);
  assert.deepEqual(placeholder.comparisons, []);
});

test("without rankings, verified history still works and other curated pairs need a matching opponent", () => {
  const plan = planFighterPeers({
    ...input, ranking: null, profileRecentFights: [
      { opponentSlug: "light-1", result: "Поражение" },
      { opponentSlug: "light-2", result: "Win" },
      { opponentSlug: "light-3", result: "Ничья" }
    ]
  }, { ...source, groups: [], pairs: [pair("light-2"), pair("light-4")] });
  const peers = buildFighterPeers(plan, roster);
  assert.deepEqual(peers.ranked, []);
  assert.deepEqual(peers.comparisons.map(item => [item.slug, item.reason]), [["light-1", "last"], ["light-2", "previous"]]);
});

test("profile sections link to the selected pair, other profiles and the division, with no self-link", () => {
  (globalThis as { React?: typeof React }).React = React;
  // Node does not bundle the component's stylesheet in a static rendering test.
  const previous = require.extensions[".css"];
  require.extensions[".css"] = () => {};
  try {
    const { FighterDivision, FighterComparisons } = require("../components/fighter-peers") as typeof import("../components/fighter-peers");
    const plan = planFighterPeers(input, { ...source, pairs: [pair("light-6")] });
    const peers = buildFighterPeers(plan, roster);
    const render = (component: typeof FighterDivision, data = peers) =>
      renderToStaticMarkup(React.createElement(component, { peers: data, locale: "ru" }));
    const division = render(FighterDivision);
    assert.match(division, /id="fighter-division"/);
    assert.match(division, /aria-current="page"/);
    assert.match(division, /href="\/ru\/fighters\/light-6"/);
    assert.doesNotMatch(division, /href="\/ru\/fighters\/light-7"/);
    assert.match(division, /href="\/ru\/rankings\/lightweight"/);
    const comparisons = render(FighterComparisons);
    assert.match(comparisons, /id="fighter-compare"/);
    assert.match(comparisons, /href="\/ru\/compare\/light-6-vs-light-7"/);
    assert.match(comparisons, /№6 в дивизионе/);
    assert.match(comparisons, /20-2-0/);
    const noProfiles = buildFighterPeers(plan, []);
    assert.equal(render(FighterDivision, noProfiles), "");
    assert.equal(render(FighterComparisons, noProfiles), "");
  } finally {
    if (previous) require.extensions[".css"] = previous;
    else delete require.extensions[".css"];
  }
});
