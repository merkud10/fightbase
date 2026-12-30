import assert from "node:assert/strict";
import test from "node:test";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { parseUfcRecentFights } = require("../scripts/sync-ufc-roster.js");
const { inferResultFromNotes } = require("../scripts/ufc-fight-notes.js");
const { saveRecentFights, replaceRecentFights } = require("../scripts/fighter-import-utils.js");
const { extractRecentFightRows } = require("../scripts/enrich-fighter-profiles.js");
const { mergeFightRecords } = require("../scripts/cleanup-ufc-fight-history.js");

// Сокращённая, но структурно точная разметка карточки с ufc.com/athlete/*:
// исход каждого бойца лежит в классе его блока с фотографией, а плашка «Win»
// на карточке одна и принадлежит победителю.
function athleteCard({
  redSlug,
  redOutcome,
  blueSlug,
  blueOutcome,
  redName,
  blueName,
  eventSlug,
  date
}: {
  redSlug: string;
  redOutcome: string;
  blueSlug: string;
  blueOutcome: string;
  redName: string;
  blueName: string;
  eventSlug: string;
  date: string;
}) {
  const plaque = '<div class="c-card-event--athlete-results__plaque win"> Win </div>';

  return `
<article class="c-card-event--athlete-results">
  <div class="c-card-event--athlete-results__fight-container">
    <div class="c-card-event--athlete-results__image c-card-event--athlete-results__red-image ${redOutcome}">
      ${redOutcome === "win" ? plaque : ""}
      <a href="https://www.ufc.com/athlete/${redSlug}"><div><img src="x.png"></div></a>
    </div>
    <div class="c-card-event--athlete-results__image c-card-event--athlete-results__blue-image ${blueOutcome}">
      ${blueOutcome === "win" ? plaque : ""}
      <a href="https://www.ufc.com/athlete/${blueSlug}"><div><img src="y.png"></div></a>
    </div>
    <div class="c-card-event--athlete-results__headline">
      <a href="https://www.ufc.com/athlete/${redSlug}">${redName}</a> vs
      <a href="https://www.ufc.com/athlete/${blueSlug}">${blueName}</a>
    </div>
  </div>
  <div class="c-card-event--athlete-results__date">${date}</div>
  <a href="https://www.ufc.com/event/${eventSlug}">event</a>
  <div class="c-card-event--athlete-results__result-label">Method</div>
  <div class="c-card-event--athlete-results__result-text">KO/TKO</div>
  <div class="c-card-event--athlete-results__result-label">Round</div>
  <div class="c-card-event--athlete-results__result-text">2</div>
  <div class="c-card-event--athlete-results__result-label">Time</div>
  <div class="c-card-event--athlete-results__result-text">4:05</div>
</article>`;
}

function wrap(cards: string) {
  return `<div id="athlete-record">${cards}</div>`;
}

test("формулировка о поражении, ничьей или отмене победы не создаёт победу", () => {
  for (const phrase of ["was submitted by", "was stopped by", "was knocked out by", "lost to", "was defeated by"]) {
    assert.equal(inferResultFromNotes(`Lopes ${phrase} Stirling via strikes`, "Bruno Lopes"), "Поражение");
  }
  assert.equal(inferResultFromNotes("Lopes was stopped by Stirling"), "Поражение");
  assert.equal(inferResultFromNotes("Lopes knocked out Stirling"), "Победа");
  assert.equal(inferResultFromNotes("Lopes fought to a split draw"), "Ничья");
  assert.equal(inferResultFromNotes("Lopes won by decision, later overturned to a No Contest"), "Несостоявшийся бой");
  assert.equal(inferResultFromNotes("Kwon took part in the tournament"), "");
  assert.equal(inferResultFromNotes("Stirling stopped Lopes", "Bruno Lopes"), "");
});

test("повторная очистка не меняет исход при объединении двух подтверждённых поражений", () => {
  const card = { result: "Поражение", opponentName: "Stirling", date: new Date("2026-03-28") };
  const full = { ...card, opponentName: "Navajo Stirling", notes: "Lopes was stopped by Navajo Stirling via strikes" };
  const merged = mergeFightRecords(card, full);
  assert.equal(merged.result, "Поражение");
  assert.equal(merged.opponentName, "Navajo Stirling");
  assert.equal(mergeFightRecords(merged, card).result, "Поражение");
});

test("UFC 4 сохраняет оба боя Боссетта за вечер и игнорирует подпись к фотографии Северна", () => {
  // На реальной странице UFC другой slug, а у проигравшего Ксавьера нет класса исхода.
  const shared = { eventSlug: "ufc-4", date: "Dec. 16, 1994" };
  const win = athleteCard({
    ...shared, redSlug: "skott-beyker-2", redOutcome: "win", redName: "Bossett",
    blueSlug: "eldo-dias-xavier", blueOutcome: "", blueName: "Xavier"
  });
  const loss = athleteCard({
    ...shared, redSlug: "dan-severn", redOutcome: "win", redName: "Severn",
    blueSlug: "skott-beyker-2", blueOutcome: "loss", blueName: "Bossett"
  }).replace('src="x.png"', 'alt="LAS VEGAS, NV - NOVEMBER 15: UFC legend Dan Severn interacts with fans"');
  const fights = parseUfcRecentFights(wrap(win + loss + loss), "skott-beyker-2", "Marcus Bossett", "Heavyweight");
  assert.equal(fights.length, 2);
  assert.equal(fights[0].opponentName, "Xavier");
  assert.equal(fights[0].result, "Победа");
  assert.equal(fights[1].opponentName, "Severn");
  assert.equal(fights[1].result, "Поражение");
  assert.equal(fights[1].date.toISOString().slice(0, 10), "1994-12-16");
});

test("нельзя брать ссылку из чужого угла или считать двух победителей", () => {
  const card = athleteCard({
    redSlug: "red", redOutcome: "win", redName: "Smith",
    blueSlug: "blue", blueOutcome: "loss", blueName: "Morris", eventSlug: "ufcr-2-0", date: "Mar. 11, 1994"
  });
  const parse = (html: string) => parseUfcRecentFights(wrap(html), "blue", "Scott Morris", "");
  assert.deepEqual(parse(card.replace('href="https://www.ufc.com/athlete/red"', "")), []);
  assert.deepEqual(parse(card.replace("blue-image loss", "blue-image win")), []);
  assert.deepEqual(parse(card.replace("Mar. 11, 1994", "Feb. 30, 1994")), []);
  assert.equal(parse(card)[0].eventName, "UFC 2");
});

test("Q&A и карточка UFC 308 с разными датами объединяются, повторный бой за тот же год сохраняется", () => {
  const card = athleteCard({
    redSlug: "ilia-topuria", redOutcome: "win", redName: "Topuria",
    blueSlug: "max-holloway", blueOutcome: "loss", blueName: "Holloway", eventSlug: "ufc-308", date: "Oct. 26, 2024"
  });
  const qna = '<div class="field--name-qna-ufc field__item">' +
    "<p><strong>UFC 308</strong> (10/30/24) Topuria knocked out Max Holloway at 1:34 of the third round</p></div>";
  const fights = parseUfcRecentFights(wrap(card) + qna, "ilia-topuria", "Ilia Topuria", "");
  assert.equal(fights.length, 1);
  assert.equal(fights[0].opponentName, "Max Holloway");
  assert.equal(fights[0].date.toISOString().slice(0, 10), "2024-10-26");
  const rematch = card.replace("Oct. 26", "Dec. 14").replace("ufc-308", "another-event");
  assert.equal(parseUfcRecentFights(wrap(card + rematch), "ilia-topuria", "Ilia Topuria", "").length, 2);
});

test("таблица Wikipedia выбирается только в разделе MMA, без кикбоксинга и боёв без исхода", () => {
  const table = (result: string) => `<table><tr><th>Res.</th><th>Record</th><th>Opponent</th><th>Method</th>
    <th>Event</th><th>Date</th></tr><tr><td>${result}</td><td>13–4</td><td>Ciryl Gane</td>
    <td>TKO (punches)</td><td>UFC Freedom 250</td><td><span>14 June 2026</span></td></tr></table>`;
  const other = '<h2 id="Kickboxing_record">Kickboxing record</h2>' + table("Win");
  const mma = '<h2 id="Mixed_martial_arts_record">Mixed martial arts record</h2><table><tr><td>Summary</td></tr></table>';
  assert.deepEqual(extractRecentFightRows(other), []);
  assert.deepEqual(extractRecentFightRows(mma + table("Scheduled") + other), []);
  const results = extractRecentFightRows(other + mma + table("Loss"), "Heavyweight", new Date("2026-09-01"));
  assert.equal(results.length, 1);
  assert.equal(results[0].result, "Поражение");
  assert.equal(results[0].opponentName, "Ciryl Gane");
});

test("частичный импорт пополняет историю без потери прежних исходов, даже с несколькими боями за день", async () => {
  const date = new Date("1994-03-11T00:00:00Z");
  function row(opponentName: string, result: string, id = opponentName) {
    return { id, fighterId: "morris", eventName: "UFC 2", date, opponentName, result };
  }
  type Row = ReturnType<typeof row>;
  const rows = [row("Patrick Smith", "Поражение"), row("Other", "Несостоявшийся бой"), row("Unclear", "Результат уточняется")];
  const db = {
    $transaction: (fn: (tx: unknown) => Promise<void>) => fn(db),
    fighterRecentFight: {
      findMany: async () => rows.map((r) => ({ ...r })),
      create: async ({ data }: { data: Row }) => {
        rows.push(data);
        return data;
      },
      update: async ({ where, data }: { where: Pick<Row, "id" | "result">; data: Partial<Row> }) => {
        const found = rows.find((r) => r.id === where.id && r.result === where.result);
        assert.ok(found);
        Object.assign(found, data);
      }
    }
  };
  await saveRecentFights(db, "morris", []);
  const incoming = [
    row("Smith", "Победа"), row("Other", "Победа"), row("Unclear", "Поражение"),
    row("Sean Daughtery", "Победа"), row("Unknown outcome", "Результат уточняется")
  ];
  await saveRecentFights(db, "morris", incoming);
  await saveRecentFights(db, "morris", incoming);
  assert.deepEqual(rows.map(({ opponentName, result }) => [opponentName, result]), [
    ["Patrick Smith", "Поражение"], ["Other", "Несостоявшийся бой"], ["Unclear", "Поражение"], ["Sean Daughtery", "Победа"]
  ]);
  const conflict = { $transaction: (fn: (tx: unknown) => Promise<void>) =>
    fn({ fighterRecentFight: { deleteMany: async () => ({ count: 0 }) } }) };
  await assert.rejects(replaceRecentFights(conflict, "morris", rows, []), /history changed/);
});

test("поражение не превращается в победу по чужой плашке", () => {
  const html = wrap(
    athleteCard({
      redSlug: "navajo-stirling",
      redOutcome: "win",
      blueSlug: "bruno-lopes",
      blueOutcome: "loss",
      redName: "Stirling",
      blueName: "Lopes",
      eventSlug: "ufc-fight-night-march-28-2026",
      date: "Mar. 28, 2026"
    })
  );

  const fights = parseUfcRecentFights(html, "bruno-lopes", "Bruno Lopes", "Light Heavyweight");

  assert.equal(fights.length, 1);
  assert.equal(fights[0].result, "Поражение");
});

test("победа того же боя читается со стороны победителя", () => {
  const html = wrap(
    athleteCard({
      redSlug: "navajo-stirling",
      redOutcome: "win",
      blueSlug: "bruno-lopes",
      blueOutcome: "loss",
      redName: "Stirling",
      blueName: "Lopes",
      eventSlug: "ufc-fight-night-march-28-2026",
      date: "Mar. 28, 2026"
    })
  );

  const fights = parseUfcRecentFights(html, "navajo-stirling", "Navajo Stirling", "Light Heavyweight");

  assert.equal(fights.length, 1);
  assert.equal(fights[0].result, "Победа");
});

test("карточка и Q&A-абзац об одном бое схлопываются в одну строку", () => {
  const card = athleteCard({
    redSlug: "navajo-stirling",
    redOutcome: "win",
    blueSlug: "bruno-lopes",
    blueOutcome: "loss",
    redName: "Stirling",
    blueName: "Lopes",
    eventSlug: "ufc-fight-night-march-28-2026",
    date: "Mar. 28, 2026"
  });

  // Второй парсер берёт название турнира из <strong> — без даты в тексте.
  const qna = `
<div class="field--name-qna-ufc">
  <div class="field__item">
    <p><strong>UFC Fight Night</strong> (3/28/26) Lopes was stopped by Navajo Stirling via strikes at 4:05 of the second round</p>
  </div>
</div>`;

  const fights = parseUfcRecentFights(wrap(card) + qna, "bruno-lopes", "Bruno Lopes", "Light Heavyweight");

  assert.equal(fights.length, 1, "разные названия одного турнира не должны давать две строки");
  assert.equal(fights[0].result, "Поражение");
});

test("отменённое решение из справки UFC не возвращает победу", () => {
  const qna = '<div class="field--name-qna-ufc"><div class="field__item">' +
    "<p><strong>UFC Fight Night</strong> (2/21/26) Idiris won a three round unanimous decision over Ode' Osbourne, overturned to a No Contest</p>" +
    "</div></div>";
  const fights = parseUfcRecentFights(qna, "alibi-idiris", "Alibi Idiris", "Flyweight");
  assert.equal(fights.length, 1);
  assert.equal(fights[0].result, "Несостоявшийся бой");
  assert.equal(fights[0].opponentName, "Ode' Osbourne");
  const win = athleteCard({
    redSlug: "alibi-idiris", redOutcome: "win", redName: "Idiris",
    blueSlug: "ode-osbourne", blueOutcome: "loss", blueName: "Osbourne",
    eventSlug: "ufc-fight-night-february-21-2026", date: "Feb. 21, 2026"
  });
  const merged = parseUfcRecentFights(wrap(win) + qna, "alibi-idiris", "Alibi Idiris", "Flyweight");
  assert.equal(merged.length, 1);
  assert.equal(merged[0].result, "Несостоявшийся бой");
});

test("Q&A Залала разбирает ничью, поражение и победу из одного абзаца независимо", () => {
  const qna = `<div class="field--name-qna-ufc field__item"><p>
    <strong>UFC on ESPN</strong> (8/13/22) Zalal fought to a three round majority draw against Da'Mon Blackshear&nbsp;<br><br>
    <strong>UFC Fight Night</strong> (6/5/21) Zalal lost a three round split decision to Sean Woodson<br><br>
    <strong>UFC 247</strong> (2/8/20) Zalal won a three round unanimous decision over Austin Lingo</p></div>`;
  const rows = parseUfcRecentFights(qna, "youssef-zalal", "Youssef Zalal", "Featherweight");
  assert.equal(rows.length, 3);
  assert.equal(rows[0].result, "Ничья");
  assert.equal(rows[0].opponentName, "Da'Mon Blackshear");
  assert.doesNotMatch(rows[0].notes, /Woodson|Lingo/);
  assert.equal(rows[1].result, "Поражение");
  assert.equal(rows[1].opponentName, "Sean Woodson");
  assert.equal(rows[2].result, "Победа");
  assert.equal(rows[2].opponentName, "Austin Lingo");
  assert.equal(rows[2].eventName, "UFC 247");
});

test("Q&A Нунес не переносит результат, метод и время на соседние бои", () => {
  const qna = `<div class="field--name-qna-ufc field__item"><p>
    <strong>UFC on ESPN </strong>(8/13/22) Nunes won a three round split decision over Cynthia Calvillo&nbsp;<br><br>
    <strong>UFC on ABC </strong>(4/10/21) Nunes was submitted by Mackenzie Dern via armbar at 4:48 of the first round<br><br>
    <strong>UFC 238 </strong>(6/8/19) Nunes lost a three round unanimous decision to Tatiana Suarez</p></div>`;
  const rows = parseUfcRecentFights(qna, "nina-nunes", "Nina Nunes", "Flyweight");
  assert.equal(rows.length, 3);
  assert.equal(rows[0].result, "Победа");
  assert.equal(rows[0].time, "5:00");
  assert.equal(rows[0].opponentName, "Cynthia Calvillo");
  assert.equal(rows[1].result, "Поражение");
  assert.equal(rows[1].method, "armbar");
  assert.equal(rows[1].time, "4:48");
  assert.equal(rows[1].opponentName, "Mackenzie Dern");
  assert.equal(rows[2].result, "Поражение");
  assert.equal(rows[2].opponentName, "Tatiana Suarez");
});

test("старые склеенные заметки и упоминание нокдауна не доказывают исход", () => {
  assert.equal(inferResultFromNotes("Zalal fought to a three round majority draw against Blackshear UFC 247 (2/8/20) Zalal won over Austin Lingo"), "");
  assert.equal(inferResultFromNotes("Lopes dropped an opponent with a kick before the decision"), "");
  assert.equal(inferResultFromNotes("Lopes dropped a three round split decision to Stirling"), "Поражение");
});

test("ничья и no contest не читаются как победа", () => {
  const draw = parseUfcRecentFights(
    wrap(
      athleteCard({
        redSlug: "fighter-a",
        redOutcome: "draw",
        blueSlug: "fighter-b",
        blueOutcome: "draw",
        redName: "A",
        blueName: "B",
        eventSlug: "ufc-fight-night-june-1-2025",
        date: "Jun. 1, 2025"
      })
    ),
    "fighter-a",
    "Fighter A",
    "Lightweight"
  );

  assert.equal(draw[0].result, "Ничья");
});
