import assert from "node:assert/strict";
import test from "node:test";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { normalizeName, looksLikeSamePerson, buildMonthWindows, parseMethod, createHistoryMatcher, collectEspnFights, syncHistory } =
  require("../scripts/sync-fight-history-from-espn.js");

const bruno = { name: "Bruno Silva", espnId: "3895544" };
const namesake = { name: "Bruno Silva", espnId: "4333158" };
const noId = { name: "Bruno Silva", espnId: null };

test("уже привязанный профиль не получает историю тёзки с другим ESPN ID", () => {
  const fighter = { ...bruno, id: "local" };
  const match = createHistoryMatcher([fighter], [namesake, noId]);
  assert.equal(match(namesake), null);
  assert.equal(match(noId), null);
  assert.equal(match({ ...bruno, name: "Bruno Souza Silva" }), fighter);
});

test("прямые ESPN ID различают двух Bruno Silva, строка без ID остаётся без привязки", () => {
  const first = { ...bruno, id: "first" };
  const second = { ...namesake, id: "second" };
  const match = createHistoryMatcher([first, second], [bruno, namesake, noId]);
  assert.equal(match(bruno), first);
  assert.equal(match(namesake), second);
  assert.equal(match(noId), null);
  assert.equal(createHistoryMatcher([first, second], [noId])(noId), null);
});

test("одна пустая карточка и два разных ESPN ID за период не дают ни одной привязки в любом порядке", () => {
  const empty = { ...noId, id: "empty" };
  const participants = [noId, bruno, { ...namesake, name: "Brúno Sílva" }];
  for (const list of [participants, [...participants].reverse()]) {
    const match = createHistoryMatcher([empty], list);
    assert.deepEqual(list.map(match), [null, null, null]);
    const linked = { ...bruno, id: "linked" };
    const linkedMatch = createHistoryMatcher([linked], list);
    assert.equal(linkedMatch(bruno), linked);
    assert.equal(linkedMatch(namesake), null);
    assert.equal(linkedMatch(noId), null);
  }
});

test("уникальное совпадение имени сохраняется при повторных боях и пропуске ESPN ID", () => {
  const empty = { ...noId, id: "empty" };
  const participants = [noId, bruno, { ...bruno, name: "Brúno Silva" }];
  const match = createHistoryMatcher([empty], participants);
  for (const participant of participants) assert.equal(match(participant), empty);
  assert.equal(createHistoryMatcher([empty], [noId])(noId), empty);
  assert.equal(createHistoryMatcher([empty, { ...empty, id: "duplicate" }], [bruno])(bruno), null);
  assert.equal(match({ name: "", espnId: null }), null);
});

test("разные варианты имени одного ESPN ID не привязываются к двум пустым карточкам", () => {
  const alias = { ...bruno, name: "Bruno Souza" };
  const first = { ...noId, id: "first" };
  const second = { ...alias, id: "second", espnId: null };
  const match = createHistoryMatcher([first, second], [bruno, alias, noId]);
  assert.equal(match(bruno), null);
  assert.equal(match(alias), null);
  assert.equal(match(noId), null);
  const linked = { ...alias, id: "linked" };
  const existing = createHistoryMatcher([first, linked], [bruno, noId]);
  assert.equal(existing(bruno), linked);
  assert.equal(existing(noId), null);
});

test("даже незавершённый бой из соседнего месяца обнаруживает тёзку до записи истории", async () => {
  const rival = { id: "888", athlete: { displayName: "Opponent Name" } };
  function competition(id: string | null, completed: boolean) {
    return {
      status: { type: { completed } },
      competitors: [{ athlete: { displayName: bruno.name, id }, winner: true }, rival]
    };
  }
  const months = [
    [competition(null, true), competition(bruno.espnId, true)],
    [competition(namesake.espnId, false)]
  ];
  const { fights, participants } = await collectEspnFights(2, async () => ({
    ok: true, json: async () => ({ events: [{ date: "2026-01-02", competitions: months.shift() }] })
  }));
  assert.equal(fights.length, 2);
  assert.equal(fights[1].competitors[0].espnId, bruno.espnId);
  const empty = { ...noId, id: "empty" };
  const match = createHistoryMatcher([empty], participants);
  for (const fight of fights) assert.equal(match(fight.competitors[0]), null);
});

test("самостоятельные буквы приводятся к латинице, а не только диакритика", () => {
  assert.equal(normalizeName("Klaudia Syguła"), normalizeName("Klaudia Sygula"));
  assert.equal(normalizeName("Michał Oleksiejczuk"), normalizeName("Michal Oleksiejczuk"));
  assert.equal(normalizeName("Jakub Wikłacz"), normalizeName("Jakub Wiklacz"));
});

test("один человек опознаётся по сокращению имени и опечатке", () => {
  assert.equal(looksLikeSamePerson("Zachary Reese", "Zach Reese"), true);
  assert.equal(looksLikeSamePerson("Cameron Teague", "Cam Teague"), true);
  assert.equal(looksLikeSamePerson("Brogdan Grad", "Bogdan Grad"), true);
  assert.equal(looksLikeSamePerson("Aswell Jr.", "Michael Aswell"), true);
});

test("фамилия с опечаткой в одну-две буквы опознаётся", () => {
  assert.equal(looksLikeSamePerson("Gianni Vasquez", "Gianni Vazquez"), true);
  assert.equal(looksLikeSamePerson("Roman Koplov", "Roman Kopylov"), true);
  assert.equal(looksLikeSamePerson("Nazim Sadkyhov", "Nazim Sadykhov"), true);
  assert.equal(looksLikeSamePerson("Elves Brenner", "Elves Brener"), true);
});

test("короткая фамилия допускает лишь одну замену", () => {
  assert.equal(looksLikeSamePerson("Takashi Soto", "Takashi Sato"), true);
  assert.equal(looksLikeSamePerson("Ivan Kort", "Ivan Kurta"), false);
});

test("девичья фамилия остаётся неразрешимой и не угадывается", () => {
  assert.equal(looksLikeSamePerson("Katlyn Chookagian", "Katlyn Cerminara"), false);
  assert.equal(looksLikeSamePerson("Tecia Torres", "Tecia Pennington"), false);
});

test("непохожие фамилии не склеиваются расстоянием редактирования", () => {
  assert.equal(looksLikeSamePerson("Ribiero", "Christian Leroy Duncan"), false);
  assert.equal(looksLikeSamePerson("Rayanne Amanda", "Rayanne dos Santos"), false);
  assert.equal(looksLikeSamePerson("Jose Silva", "Jose Souza"), false);
});

test("разные бойцы не склеиваются", () => {
  assert.equal(looksLikeSamePerson("Conor McGregor", "Nate Diaz"), false);
  assert.equal(looksLikeSamePerson("via rear-naked choke", "Ketlen Souza"), false);
  assert.equal(looksLikeSamePerson("", "Ketlen Souza"), false);
});

test("совпадение по слишком короткой фамилии не засчитывается", () => {
  assert.equal(looksLikeSamePerson("Jon Li", "Mark Li"), false);
});

test("окна покрывают запрошенное число месяцев без пропусков", () => {
  const windows = buildMonthWindows(12);

  assert.equal(windows.length, 12);
  for (const window of windows) {
    assert.match(window, /^\d{8}-\d{8}$/, `окно ${window} должно быть парой дат`);
  }
});

test("каждое окно начинается первым числом и кончается последним днём месяца", () => {
  for (const window of buildMonthWindows(6)) {
    const [start, end] = window.split("-");
    assert.equal(start.slice(6), "01", `${window}: старт не с первого числа`);

    const year = Number(end.slice(0, 4));
    const month = Number(end.slice(4, 6));
    const day = Number(end.slice(6));
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    assert.equal(day, lastDay, `${window}: конец не совпадает с последним днём месяца`);
  }
});

test("окна не повторяются", () => {
  const windows = buildMonthWindows(24);

  assert.equal(new Set(windows).size, windows.length);
});

test("диакритика и регистр не мешают сопоставлению имён", () => {
  assert.equal(normalizeName("Uroš Medić"), normalizeName("Uros Medic"));
  assert.equal(normalizeName("Jiří Procházka"), "jiri prochazka");
  assert.equal(normalizeName("Abdul-Kareem Al-Selwady"), "abdul kareem al selwady");
});

test("метод распознаётся из формулировок ESPN", () => {
  const ko = { details: [{ type: { text: "Unofficial Winner Kotko" } }] };
  const submission = { details: [{ type: { text: "Unofficial Winner Submission" } }] };
  const decision = { details: [{ type: { text: "Decision" } }] };

  assert.equal(parseMethod(ko), "KO/TKO");
  assert.equal(parseMethod(submission), "Сабмишен");
  assert.equal(parseMethod(decision), "Решение судей");
});

test("без details метод остаётся неизвестным, а не выдумывается", () => {
  assert.equal(parseMethod({}), null);
  assert.equal(parseMethod({ details: [{ type: { text: "Fight Over" } }] }), null);
});

test("попытка сабмишена не подменяет способ завершения боя", () => {
  const attempt = { type: { text: "Submission Attempt" } };
  assert.equal(parseMethod({ details: [attempt] }), null);
  assert.equal(parseMethod({ details: [attempt, { type: { text: "Unofficial Winner Kotko" } }] }), "KO/TKO");
});

const owner = { id: "local", slug: "alex-test", name: "Alex Test", espnId: "101" };
const rival = { id: "rival", slug: "john-smith", name: "John Smith", espnId: "202" };
const pending = "Результат уточняется";
const row = (result: string, opponentName = rival.name) => ({
  id: opponentName, opponentName, result, date: new Date("2025-01-11"), updatedAt: new Date("2025-01-13")
});

function bout(win = true, opponent = rival.name, opponentId = rival.espnId) {
  return {
    date: "2025-01-12T03:00:00Z",
    status: { type: { completed: true } },
    competitors: [
      { id: owner.espnId, athlete: { displayName: owner.name }, winner: win },
      { id: opponentId, athlete: { displayName: opponent }, winner: !win }
    ]
  };
}

async function runSync(recentFights: ReturnType<typeof row>[], competitions: unknown[], apply = true, name = owner.name) {
  const updates: unknown[] = [];
  const creates: Array<{ fighterId: string; result: string; opponentName: string }> = [];
  const db = {
    fighter: { findMany: async () => [{ ...owner, name, recentFights }, { ...rival, recentFights: [] }] },
    fighterRecentFight: {
      update: async (change: unknown) => updates.push(change),
      create: async ({ data }: { data: typeof creates[number] }) => creates.push(data)
    }
  };
  const report = await syncHistory(db, 1, apply, async () => ({
    ok: true, json: async () => ({ events: [{ name: "UFC", competitions }] })
  }));
  return { report, updates, creates };
}

test("полночь по Москве и американский вечер турнира не дают две строки при разнице в две даты UTC", async () => {
  const saved = { ...row("Поражение"), date: new Date("2025-01-10T21:00:00Z") };
  const { creates, updates, report } = await runSync([saved], [bout(true)]);
  assert.equal(report.resultConflicts, 1);
  assert.deepEqual(creates, []);
  assert.deepEqual(updates, []);
});

test("известный исход защищён в обоих направлениях, в том числе у сокращённого соперника и при сдвиге даты", async () => {
  for (const opponent of [rival.name, "Smith"]) {
    for (const current of ["Поражение", "Ничья", "Несостоявшийся бой", "Победа"]) {
      const { report, updates, creates } = await runSync([row(current, opponent)], [bout(current !== "Победа")]);
      assert.deepEqual(updates, []);
      assert.deepEqual(creates, []);
      assert.equal(report.resultConflicts, 1);
      assert.equal(report.conflicts[0].from, current);
      assert.equal(report.conflicts[0].to, current === "Победа" ? "Поражение" : "Победа");
      assert.equal(report.resultsCorrected, 0);
    }
  }
});

test("уточняемый результат заполняется с проверкой исходного состояния, второй боец получает обратный исход", async () => {
  const original = row(pending);
  const { updates, report, creates } = await runSync([original], [bout(false)]);
  assert.deepEqual(updates, [{
    where: { id: original.id, updatedAt: original.updatedAt, fighterId: owner.id, result: pending },
    data: { result: "Поражение" }
  }]);
  assert.equal(report.resultsCorrected, 1);
  assert.deepEqual(creates.map((item) => [item.fighterId, item.result]), [[rival.id, "Победа"]]);
});

test("раскрытие фамилии при известном результате не перезаписывает результат", async () => {
  const { updates } = await runSync([row("Победа", "Smith")], [bout()]);
  assert.equal(updates.length, 1);
  const { data } = updates[0] as { data: Record<string, unknown> };
  assert.equal(data.opponentName, rival.name);
  assert.equal("result" in data, false);
});

test("чужой ESPN ID у владельца или похожая фамилия соперника не дают записать победу", async () => {
  for (const [name, opponent, reason] of [
    ["Mike Test", rival.name, "fighter_mismatch"],
    [owner.name, "Mark Smith", "opponent_mismatch"],
    [owner.name, "John Smyth", "opponent_mismatch"]
  ]) {
    const { report, updates, creates } = await runSync([row(pending, opponent)], [bout()], true, name);
    assert.deepEqual(updates, []);
    assert.deepEqual(creates, []);
    assert.equal(report.conflicts[0].reason, reason);
  }
});

test("на турнире с несколькими боями сверяется пара, сокращённая фамилия двух соперников не даёт совпадения", async () => {
  const competitions = [bout(), bout(false, "Mark Smith", "303")];
  const ambiguous = await runSync([row(pending, "Smith")], competitions);
  assert.deepEqual(ambiguous.updates, []);
  assert.deepEqual(ambiguous.creates, []);
  const two = await runSync([row(pending, "Mark Smith"), row(pending)], competitions);
  assert.deepEqual(two.updates.map((item) => {
    const { where, data } = item as { where: { id: string }; data: { result: string } };
    return [where.id, data.result];
  }), [[rival.name, "Победа"], ["Mark Smith", "Поражение"]]);
  const fresh = await runSync([], competitions);
  assert.deepEqual(fresh.creates.filter((item) => item.fighterId === owner.id).map((item) => item.opponentName),
    [rival.name, "Mark Smith"]);
});

test("перестановка участников и дубль ESPN на следующий день не меняют исход, противоречивый дубль блокирует запись", async () => {
  const reversed = bout();
  reversed.competitors.reverse();
  reversed.date = "2025-01-11T00:00:00Z";
  const fresh = await runSync([], [reversed, bout()]);
  assert.deepEqual(fresh.creates.map((item) => [item.fighterId, item.result]), [[rival.id, "Поражение"], [owner.id, "Победа"]]);
  for (const competitions of [[reversed, bout(false)], [bout(false), reversed], [reversed, bout(true, "Johnny Smith")]]) {
    const { creates, updates, report } = await runSync([], competitions);
    assert.deepEqual(creates, []);
    assert.deepEqual(updates, []);
    assert.equal(report.conflicts[0].reason, "conflicting_espn_rows");
  }
});

test("при частичной истории за день добавляется только недостающий бой этого владельца", async () => {
  const { creates, updates, report } = await runSync([row("Победа")], [bout(), bout(false, "Mark Smith", "303")]);
  assert.deepEqual(updates, []);
  assert.deepEqual(report.conflicts, []);
  assert.deepEqual(creates.filter((item) => item.fighterId === owner.id).map((item) => [item.opponentName, item.result]),
    [["Mark Smith", "Поражение"]]);
});

test("невалидные пары и неоднозначный исход не порождают победу", async () => {
  const pairs = [true, false].map((flag) => {
    const fight = bout();
    fight.competitors[1].winner = fight.competitors[0].winner = flag;
    return fight;
  });
  const { creates, report } = await runSync([], [
    ...pairs, bout(true, rival.name, owner.espnId), bout(true, owner.name), { ...bout(), date: "bad" },
    { ...bout(), status: { type: { completed: true }, result: { name: "no-contest" } } }
  ]);
  assert.equal(report.espnFights, 0);
  assert.deepEqual(creates, []);
});

test("dry-run сообщает о конфликтах и предстоящих исправлениях без изменений", async () => {
  const { creates, updates, report } = await runSync([row(pending)], [bout()], false);
  assert.deepEqual(creates, []);
  assert.deepEqual(updates, []);
  assert.equal(report.resultsRevealed, 1);
  assert.equal(report.newRows, 1);
  const conflict = await runSync([row("Поражение")], [bout()], false);
  assert.equal(conflict.report.resultConflicts, 1);
});
