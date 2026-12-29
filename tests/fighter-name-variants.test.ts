import assert from "node:assert/strict";
import test from "node:test";

import { mentionsFighterFullName, segmentFighterMentions } from "../lib/fighter-mentions";
import { verifiedArticleFighterSlugs } from "../lib/fighter-name-variants";

const ivan = { id: "f1", slug: "ivan-gnizditskiy", name: "Ivan Gnizditskiy", nameRu: "Иван Гниздицкий" };
const title = "Непобеждённый финишер Иван Гнездицкий подписал контракт с UFC после срыва выступления в Претендентской серии";

test("the verified profile matches both spellings in the headline or lead and in a paragraph", () => {
  for (const value of [title, "Ивана Гнездицкого", "Ивану Гниздицкому", "Иваном\u00a0Гнездицким", "Об Иване Гниздицком"]) {
    assert.equal(mentionsFighterFullName(ivan, value), true);
    assert.deepEqual(verifiedArticleFighterSlugs({ title: value, excerpt: "" }), [ivan.slug]);
    assert.deepEqual(verifiedArticleFighterSlugs({ title: "", excerpt: value }), [ivan.slug]);
  }
  const linked = new Set<string>();
  const first = segmentFighterMentions("С Иваном Гнездицким говорил Иван Гниздицкий.", [ivan], linked);
  assert.deepEqual(first.filter((segment) => segment.type === "fighter"), [
    { type: "fighter", value: "Иваном Гнездицким", slug: ivan.slug }
  ]);
  assert.deepEqual(segmentFighterMentions(title, [ivan], linked), [{ type: "text", value: title }]);
});

test("an alias cannot match the wrong fighter, a surname, a partial word or two separate fields", () => {
  assert.equal(mentionsFighterFullName({ ...ivan, slug: "another-ivan" }, title), false);
  for (const value of [
    "Менеджер Гнездицкого Али Аскаров",
    "Игорь Гниздицкий", "Иван и Гнездицкий", "Псевдоиван Гнездицкий", "Иван Гнездицкий-Иванов",
    "Иван Гнездицкийский", "Ивана Гнездицкий"
  ]) {
    assert.equal(mentionsFighterFullName(ivan, value), false);
    assert.deepEqual(verifiedArticleFighterSlugs({ title: value, excerpt: "" }), []);
  }
  assert.deepEqual(verifiedArticleFighterSlugs({ title: "Имя Иван", excerpt: "Гнездицкий подписал контракт" }), []);
});

test("archive reads link both ways, preserve manual links and avoid querying unrelated profiles", async () => {
  const linked = { articleId: "a1", fighterId: ivan.id, fighter: ivan };
  const article = { id: "a1", title, excerpt: "", coverImageUrl: "/logo.png" };
  let saved = false;
  let fighterQueries = 0;
  let archiveQueries = 0;
  const stub = {
    article: {
      findFirst: async () => ({ ...article, fighterMap: saved ? [linked] : [] }),
      findMany: async () => {
        archiveQueries++;
        return [article, { id: "a2", title: "Игорь Гнездицкий", excerpt: "" }];
      }
    },
    fighter: {
      findMany: async (args: unknown) => {
        fighterQueries++;
        assert.deepEqual(args, { where: { slug: { in: [ivan.slug] } } });
        return [ivan];
      }
    }
  };
  const globals = globalThis as { prisma?: unknown };
  const original = globals.prisma;
  globals.prisma = stub;
  try {
    const { prisma } = await import("../lib/prisma");
    assert.equal(prisma, stub);
    const { articleFighterWhere, getArticlePageData } = await import("../lib/db/articles");
    assert.deepEqual((await getArticlePageData("archive"))?.fighterMap, [linked]);
    saved = true;
    assert.deepEqual((await getArticlePageData("linked"))?.fighterMap, [linked]);
    assert.equal(fighterQueries, 1);
    assert.deepEqual(await articleFighterWhere(ivan), {
      OR: [{ fighterMap: { some: { fighterId: ivan.id } } }, { id: { in: ["a1"] } }]
    });
    assert.deepEqual(await articleFighterWhere({ slug: "other", id: "f2" }), { fighterMap: { some: { fighterId: "f2" } } });
    assert.equal(archiveQueries, 1);
  } finally {
    if (original === undefined) delete globals.prisma;
    else globals.prisma = original;
  }
});
