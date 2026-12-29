import { fighterMentionExcerpt, prioritizeStories } from "@/lib/fighter-stories";
import { mentionsFighterFullName, type MentionFighter } from "@/lib/fighter-mentions";
import { prisma } from "@/lib/prisma";
import type { getFighterPageData } from "./fighters";

type Stories = NonNullable<Awaited<ReturnType<typeof getFighterPageData>>>["relatedArticles"];

export async function getFighterStories(fighter: MentionFighter, articles: Stories) {
  const candidates = prioritizeStories(fighter, articles);
  // Подгружаем большие тексты максимум двух публикаций. Если в них
  // нет имени, добираем карточки из заголовков и лидов ниже по списку.
  const missing = candidates.slice(0, 2).filter(story =>
    !mentionsFighterFullName(fighter, story.title) && !mentionsFighterFullName(fighter, story.excerpt));
  const sections = missing.length ? await prisma.articleSection.findMany({
    where: { articleId: { in: missing.map(story => story.id) } },
    select: { articleId: true, body: true },
    orderBy: { sortOrder: "asc" }
  }) : [];
  const featured: Array<Stories[number] & { context: string | null }> = [];
  for (const story of candidates) {
    const titled = mentionsFighterFullName(fighter, story.title);
    const context = titled ? null : fighterMentionExcerpt(fighter, [
      story.excerpt, ...sections.filter(section => section.articleId === story.id).map(section => section.body)
    ]);
    if (titled || context) featured.push({ ...story, context });
    if (featured.length === 2) break;
  }
  return { featured, rest: articles.filter(article => !featured.some(item => item.id === article.id)) };
}
