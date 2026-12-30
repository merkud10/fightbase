#!/usr/bin/env node

const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

const { inferResultFromNotes } = require("./ufc-fight-notes");

async function main() {
  const apply = process.argv.includes("--apply");
  const fights = await prisma.fighterRecentFight.findMany({
    where: {
      fighter: {
        promotion: {
          slug: "ufc"
        }
      },
      notes: {
        not: null
      }
    },
    select: {
      id: true,
      updatedAt: true,
      result: true,
      notes: true,
      opponentName: true,
      fighter: {
        select: {
          slug: true,
          name: true
        }
      }
    }
  });

  let checked = 0;
  let updated = 0;
  let conflicts = 0;
  let pending = 0;
  const samples = [];

  for (const fight of fights) {
    checked += 1;
    const detected = inferResultFromNotes(fight.notes, fight.fighter.name);
    if (!detected || detected === fight.result) {
      continue;
    }

    // Заметка сама по себе не опровергает протокол или пересмотр исхода.
    if (fight.result === "Результат уточняется") {
      pending += 1;
      if (apply) {
        const change = await prisma.fighterRecentFight.updateMany({
          where: { id: fight.id, result: fight.result, updatedAt: fight.updatedAt },
          data: { result: detected }
        });
        updated += change.count;
      }
    } else {
      conflicts += 1;
    }
    if (samples.length < 50) {
      samples.push({
        fighterSlug: fight.fighter.slug,
        fighterName: fight.fighter.name,
        opponentName: fight.opponentName,
        previousResult: fight.result,
        nextResult: detected
      });
    }
  }

  console.log(
    JSON.stringify(
      {
        checked,
        mode: apply ? "apply" : "dry-run",
        pending,
        conflicts,
        updated,
        samples
      },
      null,
      2
    )
  );
}

main()
  .catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
