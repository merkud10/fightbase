import test from "node:test";
import assert from "node:assert/strict";

import { buildCardHighlights, buildEventSeoName, buildUpcomingEventHeading, buildUpcomingEventTitle, nextCardLabel, isRealMainEvent, surname } from "../lib/event-seo";

const real = { a: { slug: "ciryl-gane", name: "Сирил Ган" }, b: { slug: "josh-hokit", name: "Джош Хокит" } };
const tba = { a: { slug: "opponent-tba", name: "Opponent TBA" }, b: { slug: "tba", name: "TBA" } };

test("surname берёт последнее слово имени", () => {
  assert.equal(surname("Хосе Мигель Дельгадо"), "Дельгадо");
  assert.equal(surname("  Ган "), "Ган");
});

test("isRealMainEvent отсекает заглушки TBA, но не фамилии с «tba» внутри", () => {
  assert.equal(isRealMainEvent(real), true);
  assert.equal(isRealMainEvent(tba), false);
  assert.equal(isRealMainEvent({ a: real.a, b: { slug: "batbayar-tba", name: "TBA" } }), false);
  assert.equal(isRealMainEvent({ a: real.a, b: { slug: "batgerel-batbayar", name: "Батгэрэл Батбаяр" } }), true);
  assert.equal(isRealMainEvent(null), false);
});

test("номерной турнир получает «ЮФС N» и фамилии главного боя", () => {
  assert.equal(buildEventSeoName("UFC 334: Gane vs. Hokit", real), "UFC 334 (ЮФС 334) Ган — Хокит");
  assert.equal(buildEventSeoName("UFC 335", tba), "UFC 335 (ЮФС 335)");
  assert.equal(buildEventSeoName("UFC 335", null), "UFC 335 (ЮФС 335)");
});

test("именной турнир меняет английские фамилии на русские", () => {
  const main = { a: { slug: "renato-moicano", name: "Ренато Мойкано" }, b: { slug: "tom-nolan", name: "Том Нолан" } };
  assert.equal(buildEventSeoName("UFC Fight Night: Moicano vs. Nolan", main), "UFC Fight Night: Мойкано — Нолан");
  assert.equal(buildEventSeoName("Noche UFC: Silva vs. Delgado", main), "Noche UFC: Мойкано — Нолан");
});

test("без главного боя или без «vs» в названии имя не трогаем", () => {
  assert.equal(buildEventSeoName("UFC Fight Night: Moicano vs. Nolan", tba), "UFC Fight Night: Moicano vs. Nolan");
  assert.equal(buildEventSeoName("Dana White's Contender Series: Season 10, Week 7", real), "Dana White's Contender Series: Season 10, Week 7");
  assert.equal(buildEventSeoName("UFC Fight Night Paris", real), "UFC Fight Night Paris");
});

test("заголовок номерного турнира ставит «кард» сразу после номера", () => {
  assert.equal(buildUpcomingEventTitle("UFC 334: Gane vs. Hokit", real), "UFC 334 (ЮФС 334) кард: Ган — Хокит, дата и время по Москве");
  assert.equal(buildUpcomingEventTitle("UFC 335", tba), "UFC 335 (ЮФС 335): кард участников, дата и время по Москве");
  // H1 повторяет начало title, иначе Google ставит в сниппет H1 без «кард».
  assert.equal(buildUpcomingEventHeading("UFC 334: Gane vs. Hokit", real), "UFC 334 (ЮФС 334) кард: Ган — Хокит");
  assert.ok(buildUpcomingEventTitle("UFC 334: Gane vs. Hokit", real).startsWith(buildUpcomingEventHeading("UFC 334: Gane vs. Hokit", real)));
  assert.equal(buildUpcomingEventHeading("UFC 335", tba), "UFC 335 (ЮФС 335)");
  const main = { a: { slug: "renato-moicano", name: "Ренато Мойкано" }, b: { slug: "tom-nolan", name: "Том Нолан" } };
  assert.equal(buildUpcomingEventTitle("UFC Fight Night: Moicano vs. Nolan", main), "UFC Fight Night: Мойкано — Нолан: кард участников, дата и время по Москве");
});

test("в описание идут пары карда без заглушек TBA", () => {
  const pereira = { a: { slug: "sergei-pavlovich", name: "Сергей Павлович" }, b: { slug: "alex-pereira", name: "Алекс Перейра" } };
  assert.deepEqual(buildCardHighlights([pereira, tba, real, null, pereira, real]), ["Павлович — Перейра", "Ган — Хокит", "Павлович — Перейра"]);
  assert.deepEqual(buildCardHighlights([tba, null]), []);
});

test("hub metadata names the scheduled main event and omits placeholders", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  const event = { name: "UFC 335: Gane vs Hokit", date: new Date("2026-12-13T00:00:00Z") };
  const fight = { isMainEvent: true, fighterA: { ...real.a, nameRu: null }, fighterB: { ...real.b, nameRu: null } };
  assert.equal(nextCardLabel({ ...event, fights: [fight] }, now), "UFC 335 Ган — Хокит, 13 декабря");
  assert.equal(nextCardLabel({ ...event, fights: [{ ...fight, fighterB: { ...tba.b, nameRu: null } }] }, now), "UFC 335, 13 декабря");
  assert.equal(nextCardLabel({ ...event, name: "UFC Fight Night", fights: [] }, now), "UFC, 13 декабря");
  assert.equal(nextCardLabel({ ...event, fights: [fight] }, new Date("2026-12-20")), null);
  assert.equal(nextCardLabel({ ...event, name: "UFC Fight Night", fights: [fight] }, now), "UFC: Ган — Хокит, 13 декабря");
  assert.equal(nextCardLabel(), null);
});
