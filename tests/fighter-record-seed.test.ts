import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const recordUtils = require("../scripts/fighter-record.js");
const { parseUfcProfile, planUfcRecordUpdate } = require("../scripts/sync-ufc-roster.js");

test("seed заполняет рекорд и био один раз и сохраняет последующие исправления", async () => {
  type Card = { slug: string; record: string; bio: string };
  const cards = new Map<string, Card>();
  const imports: Record<string, unknown> = {
    "@prisma/client": { PrismaClient: class {
      promotion = { findMany: async () => [{ id: "ufc", slug: "ufc" }] };
      fighter = {
        findUnique: async ({ where }: { where: { slug: string } }) =>
          cards.has(where.slug) ? { id: where.slug } : null,
        create: async ({ data }: { data: Card }) => cards.set(data.slug, data),
        update: async ({ where, data }: { where: { id: string }; data: Partial<Card> }) => {
          assert.ok(!("record" in data) && !("bio" in data));
          Object.assign(cards.get(where.id)!, data);
        }
      };
      async $disconnect() {}
    } },
    "./fighter-record": recordUtils,
    "./local-image-store": { persistImageLocally: async () => "/test.jpg" },
    https: { get() { throw new Error("offline"); } }
  };
  const script = readFileSync("scripts/seed-fighter-cards.js", "utf8");
  const seed = () => runInNewContext(script, {
    require: (name: string) => {
      if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
      return imports[name];
    },
    console: { log() {}, error: (message: string) => assert.fail(message) }
  });

  await seed();
  const topuria = cards.get("ilia-topuria");
  assert.ok(topuria);
  assert.match(topuria.record, /^\d+-\d+-\d+$/);
  assert.ok(topuria.bio);
  topuria.record = "17-1-0";
  topuria.bio = "Проверенная редактором биография.";
  await seed();
  assert.equal(cards.get("ilia-topuria")?.record, "17-1-0");
  assert.equal(cards.get("ilia-topuria")?.bio, "Проверенная редактором биография.");
});

const current = { id: "topuria", record: "17-1-0" };
const profileHtml = (record: string) =>
  `<h1 class="hero-profile__name">Ilia Topuria</h1><p class="hero-profile__division-body">${record} (W-L-D)</p>`;

test("ручная загрузка UFC не записывает старый, равный или некорректный рекорд", () => {
  for (const raw of ["17-0", "18-0-0", "17-1", "0-0-0", "1 8-1", "—", ""]) {
    assert.equal(parseUfcProfile(profileHtml(raw), "ilia-topuria", current).record, current.record);
    assert.deepEqual(planUfcRecordUpdate(current, raw), { where: { id: current.id }, data: {} });
  }
});

test("новый рекорд UFC нормализуется, обновление проверяет прежнее значение в БД", () => {
  const html = profileHtml("18-1");
  assert.equal(parseUfcProfile(html, "ilia-topuria", null).record, "18-1-0");
  assert.equal(parseUfcProfile(html.replace("W-L-D", "В-П-Н"), "ilia-topuria", null).record, "18-1-0");
  const profile = parseUfcProfile(html, "ilia-topuria", current);
  assert.equal(profile.record, "18-1-0");
  assert.deepEqual(planUfcRecordUpdate(current, profile.record), {
    where: { id: current.id, record: "17-1-0" },
    data: { record: "18-1-0" }
  });
});
