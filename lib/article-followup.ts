import { mentionsFighterFullName, type MentionFighter } from "@/lib/fighter-mentions";
import { isPlaceholderFightSlug } from "@/lib/sitemap-entries";

type Fighter = MentionFighter & { id: string };
export type FollowupArticle = {
  title: string;
  publishedAt: Date;
  event: { id: string; date: Date } | null;
  tagMap?: readonly { tag: { slug: string } }[];
  fighterMap: readonly { fighter: Fighter }[];
};

function isRealFighter(fighter: Fighter) {
  return Boolean(fighter.id && fighter.slug && fighter.name.trim()) &&
    !isPlaceholderFightSlug(fighter.slug.toLowerCase()) && !/\b(?:tba|tbd)\b/i.test(fighter.name);
}

// Привязка к статье может означать мимолётное упоминание в тексте.
// В заголовке ищем полное имя. Для двух героев нужен именно их очный бой.
export function articleFollowupTarget(article: FollowupArticle, now: Date) {
  // Дата публикации показана по Москве. Event.date — календарный день в 00:00 UTC.
  // Бой в день публикации мог состояться до выхода статьи.
  const from = new Date(article.publishedAt.getTime() + 3 * 60 * 60 * 1000);
  from.setUTCHours(24, 0, 0, 0);
  if (!(from <= now)) return null;

  const named = article.fighterMap
    .map(({ fighter }) => fighter)
    .filter((fighter) => mentionsFighterFullName(fighter, article.title));
  const [first, second] = named;
  if (!first || named.length > 2 || !named.every(isRealFighter)) return null;
  if (second && (first.id === second.id || first.name.toLowerCase() === second.name.toLowerCase() ||
    (first.nameRu && first.nameRu === second.nameRu))) return null;

  // У анонса с известным турниром нельзя подменять снятую с карда пару
  // другим выступлением того же спортсмена.
  const event = article.event && article.event.date >= from ? article.event : null;
  if (event && event.date > now) return null;
  const recap = article.tagMap?.some(({ tag }) => ["results", "post-fight", "postfight"].includes(tag.slug));
  return { fighterId: first.id, opponentId: second?.id, eventId: event?.id, from, now, recap };
}

export type FollowupFight = {
  slug: string | null;
  status: string;
  resultType: string | null;
  winnerFighterId: string | null;
  method: string | null;
  resultRound: number | null;
  fighterA: Fighter;
  fighterB: Fighter;
  event: { id: string; slug: string; name: string; status: string; date: Date };
  predictionSnapshot: { eventId: string } | null;
};

export function selectArticleFollowup(
  target: NonNullable<ReturnType<typeof articleFollowupTarget>>,
  fights: readonly FollowupFight[]
) {
  const { fighterId, opponentId, eventId, from, now } = target;
  const [fight, other] = fights.filter(({ fighterA, fighterB, event, status }) => {
    const opponent = fighterA.id === fighterId ? fighterB : fighterB.id === fighterId ? fighterA : null;
    return opponent && (!opponentId || opponent.id === opponentId) && (!eventId || event.id === eventId) &&
      status === "completed" && event.status === "completed" && event.date >= from && event.date <= now;
  }).sort((a, b) => a.event.date.getTime() - b.event.date.getTime());

  // Два результата за один день или неподтверждённый исход первого боя —
  // лучше оставить историческую статью без врезки.
  if (!fight || fight.event.date.getTime() === other?.event.date.getTime()) return null;
  const { fighterA, fighterB, winnerFighterId, resultType, event, slug, predictionSnapshot } = fight;
  if (!event.slug || !event.name.trim() || !isRealFighter(fighterA) || !isRealFighter(fighterB) ||
      fighterA.id === fighterB.id || fighterA.slug === fighterB.slug || isPlaceholderFightSlug(slug)) return null;
  const winner = winnerFighterId === fighterA.id ? fighterA : winnerFighterId === fighterB.id ? fighterB : null;
  if (!(resultType === "win" && winner) && !(resultType === "draw" && winnerFighterId === null)) return null;

  // Снимки старых прогнозов могут исчезнуть. В таком случае результат
  // остаётся в карде. Используем текущие адреса из связанных записей.
  const hasBreakdown = Boolean(slug && predictionSnapshot?.eventId === event.id);
  const resultPath = hasBreakdown ? `/predictions/${event.slug}/${slug}` : `/events/${event.slug}`;
  // У ночных турниров день в источнике и московская дата могут расходиться.
  // В отчётах с турнира дата публикации иногда предшествует дате самого боя.
  const daysSincePublication = 1 + Math.floor((event.date.getTime() - from.getTime()) / 86_400_000);
  const useResultHeading = daysSincePublication === 1 || (Boolean(target.recap) && daysSincePublication <= 3);
  return { fight, winner, hasBreakdown, resultPath, useResultHeading };
}
