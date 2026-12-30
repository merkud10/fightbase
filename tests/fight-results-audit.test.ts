import assert from "node:assert/strict";
import test from "node:test";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { auditHistory } = require("../scripts/repair-ufc-fabricated-wins.js");

function row(id: string, opponentName: string, result: string, day = 11) {
  return { id, opponentName, result, eventName: "UFC 2", date: new Date(Date.UTC(1994, 2, day)) };
}
function fighter(name: string, ...recentFights: ReturnType<typeof row>[]) {
  return { id: name, name, slug: name.toLowerCase().replace(/ /g, "-"), recentFights };
}

test("проверка номерного турнира привязана к двум участникам, даже когда один дрался дважды", () => {
  const a = fighter("Scott Morris", row("a", "Sean Daugherty", "Победа"), row("b", "Patrick Smith", "Победа"));
  const b = fighter("Patrick Smith", row("c", a.name, "Победа", 9));
  const c = fighter("Sean Daugherty", row("d", a.name, "Поражение"));
  const audit = auditHistory([a, b, c]);
  assert.equal(audit.paired, 2);
  assert.equal(audit.duplicates.length, 0);
  assert.deepEqual(audit.conflicts.map((item: { rows: string[] }) => item.rows), [["b", "c"]]);
});

test("ничьи, NC, реванши и совпадающие имена не дают ложных двойных побед", () => {
  const a = fighter("A Doe", row("a", "B Smith", "Ничья"), row("b", "B Smith", "Несостоявшийся бой", 24));
  const b = fighter("B Smith", row("c", a.name, "Ничья"), row("d", a.name, "Несостоявшийся бой", 24));
  const audit = auditHistory([a, b]);
  assert.equal(audit.paired, 2);
  assert.deepEqual(audit.conflicts, []);
  assert.deepEqual(audit.duplicates, []);
  assert.equal(auditHistory([a, b, { ...b, id: "another" }]).paired, 0);
});

test("дубль в одной карточке отделён от ошибки в карточках двух бойцов", () => {
  const a = fighter("A Doe", row("a", "B Smith", "Поражение"), row("b", "B Smith", "Победа"));
  const b = fighter("B Smith", row("c", a.name, "Результат уточняется"));
  const audit = auditHistory([a, b]);
  assert.equal(audit.pending, 1);
  assert.equal(audit.duplicates.length, 1);
  assert.deepEqual(audit.conflicts, []);
});
