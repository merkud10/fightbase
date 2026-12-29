// Подтягивает фразу о рекорде в биографии к текущему рекорду бойца
// (scripts/bio-record.js). Биография пишется один раз, а рекорд синки
// обновляют после каждого боя — без этого текст расходится с шапкой карточки.
//
//   node scripts/sync-bio-records.js            # сухой прогон
//   node scripts/sync-bio-records.js --apply    # запись
//
// Ежедневный крон: cron-tasks.sh sync-bio-records. В английском тексте
// допускаются только явные фразы о рекорде, не произвольные числа и адреса.

const { PrismaClient } = require("@prisma/client");

const { syncBioRecord } = require("./bio-record");

const prisma = new PrismaClient();

async function main() {
  const apply = process.argv.includes("--apply");
  const fighters = await prisma.fighter.findMany({
    select: { id: true, slug: true, record: true, bio: true, bioEn: true, updatedAt: true }
  });
  const changes = fighters
    .map((fighter) => ({
      ...fighter, nextBio: syncBioRecord(fighter.bio, fighter.record, "ru"),
      nextBioEn: syncBioRecord(fighter.bioEn, fighter.record, "en")
    }))
    .filter((fighter) => fighter.nextBio !== fighter.bio || fighter.nextBioEn !== fighter.bioEn);

  for (const fighter of changes.slice(0, apply ? 0 : 10)) {
    console.log(`[would update] ${fighter.slug} (${fighter.record})`);
  }

  let updated = 0;
  if (apply) {
    for (const fighter of changes) {
      const { id, record, updatedAt } = fighter;
      const result = await prisma.fighter.updateMany({
        where: { id, record, updatedAt },
        data: { bio: fighter.nextBio, bioEn: fighter.nextBioEn }
      });
      updated += result.count;
    }
  }

  console.log(JSON.stringify({ checked: fighters.length, updated, planned: changes.length }));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
