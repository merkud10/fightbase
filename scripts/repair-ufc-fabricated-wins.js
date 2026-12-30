#!/usr/bin/env node

// Проверяет обе записи одного боя во всём архиве, в том числе на номерных
// турнирах. Год в названии не доказывает ошибку, а два одинаковых исхода
// не подсказывают, кто выиграл. Для исправления нужен протокол турнира.
const { PrismaClient } = require("@prisma/client");
const { fighterNameKey } = require("./fighter-name-matching");

const inverse = new Map([
  ["Победа", "Поражение"], ["Поражение", "Победа"],
  ["Ничья", "Ничья"], ["Несостоявшийся бой", "Несостоявшийся бой"]
]);

function auditHistory(fighters) {
  const owners = new Map();
  for (const fighter of fighters) {
    const key = fighterNameKey(fighter.name);
    if (key) owners.set(key, owners.has(key) ? null : fighter);
  }

  let rows = 0, pending = 0, paired = 0;
  const conflicts = [], duplicates = [];
  const pairs = new Map();
  for (const fighter of fighters) {
    for (const row of fighter.recentFights) {
      rows++;
      if (!inverse.has(row.result)) {
        pending++;
        continue;
      }
      const other = owners.get(fighterNameKey(row.opponentName));
      if (!other || other.id === fighter.id || owners.get(fighterNameKey(fighter.name)) !== fighter) continue;
      const key = [fighter.id, other.id].sort().join("|");
      const entries = pairs.get(key) || [];
      const day = Math.floor(row.date.getTime() / 86400000);
      for (const saved of entries) {
        if (Math.abs(saved.day - day) > 2) continue;
        const sameProfile = saved.fighter.id === fighter.id;
        if (!sameProfile) paired++;
        if (!sameProfile && saved.row.result === inverse.get(row.result)) continue;
        const list = sameProfile ? duplicates : conflicts;
        list.push({
          fighter: fighter.slug, opponent: other.slug, date: row.date.toISOString().slice(0, 10),
          rows: [saved.row.id, row.id], results: [saved.row.result, row.result]
        });
      }
      entries.push({ fighter, row, day });
      pairs.set(key, entries);
    }
  }
  return { profiles: fighters.length, rows, pending, paired, conflicts, duplicates };
}

async function main(db) {
  if (process.argv.includes("--apply")) {
    throw new Error("Сверка не меняет исходы по названию турнира. Запустите без --apply и проверьте расхождения по протоколам.");
  }
  const fighters = await db.fighter.findMany({
    select: {
      id: true, name: true, slug: true,
      recentFights: { select: { id: true, date: true, opponentName: true, result: true } }
    }
  });
  const result = auditHistory(fighters);
  console.log(JSON.stringify({ mode: "dry-run", ...result }));
}

if (require.main === module) {
  const db = new PrismaClient();
  main(db).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(() => db.$disconnect());
}

module.exports = { auditHistory };
