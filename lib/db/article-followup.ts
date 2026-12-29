import { articleFollowupTarget, selectArticleFollowup, type FollowupArticle } from "@/lib/article-followup";
import { prisma } from "@/lib/prisma";

const fighter = { select: { id: true, slug: true, name: true, nameRu: true } };

export async function getArticleFollowup(article: FollowupArticle) {
  const target = articleFollowupTarget(article, new Date());
  if (!target) return null;

  const { fighterId, opponentId, eventId, from, now } = target;
  const fights = await prisma.fight.findMany({
    where: {
      status: "completed",
      event: { id: eventId, status: "completed", date: { gte: from, lte: now } },
      OR: [
        { fighterAId: fighterId, fighterBId: opponentId },
        { fighterBId: fighterId, fighterAId: opponentId }
      ]
    },
    orderBy: { event: { date: "asc" } },
    take: 2,
    select: {
      slug: true, status: true, resultType: true, winnerFighterId: true, method: true, resultRound: true,
      fighterA: fighter,
      fighterB: fighter,
      event: { select: { id: true, name: true, slug: true, date: true, status: true } },
      predictionSnapshot: { select: { eventId: true } }
    }
  });
  return selectArticleFollowup(target, fights);
}
