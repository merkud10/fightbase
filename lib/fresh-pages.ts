import { getArticleRouteBase } from "@/lib/article-routes";
import { isPoundForPoundRankingGroup, parseRankChange } from "@/lib/ufc-rankings";
import { getUfcOfficialRankingLinks, getUfcRankingSnapshot } from "@/lib/db";
import { prisma } from "@/lib/prisma";
import { findRankingDivision } from "@/lib/ranking-divisions";
import { isPlaceholderFightSlug, looksLikeLowQualitySlug } from "@/lib/sitemap-entries";

export type FreshPage = { path: string; lastModified: Date };

// Страницы, изменённые после `since`: статьи, турниры, прогнозы и рейтинг, плюс их
// разделы и главная. Общий источник для IndexNow (Яндекс) и /sitemap-fresh.xml (Google).
// Для профилей берём конкретные бои и изменения позиций, а не массовый Fighter.updatedAt.
// `includeUpcomingEvents` добавляет все ближайшие турниры независимо от правок:
// по «юфс N кард» страница должна быть в индексе за недели до даты, а не накануне.
export async function getFreshPages(since: Date, { includeUpcomingEvents = false, includeFighters = false } = {}): Promise<FreshPage[]> {
  const [articles, events, snapshots, rankingSnapshot] = await Promise.all([
    prisma.article.findMany({
      where: { status: "published", updatedAt: { gt: since } },
      select: { slug: true, category: true, updatedAt: true }
    }),
    prisma.event.findMany({
      where: includeUpcomingEvents
        ? { OR: [{ updatedAt: { gt: since } }, { status: "upcoming" }] }
        : { updatedAt: { gt: since } },
      select: { slug: true, status: true, updatedAt: true }
    }),
    prisma.fightPredictionSnapshot.findMany({
      where: { OR: [
        { updatedAt: { gt: since } },
        { fight: { status: "completed", updatedAt: { gt: since }, event: { date: { gte: since } } } }
      ] },
      select: { updatedAt: true, fight: { select: { slug: true, status: true, updatedAt: true, event: { select: { slug: true } } } } }
    }),
    getUfcRankingSnapshot()
  ]);
  const pages = new Map<string, Date>();
  const add = (path: string, lastModified: Date) => {
    const current = pages.get(path);
    if (!current || current < lastModified) pages.set(path, lastModified);
  };

  for (const article of articles) {
    const base = getArticleRouteBase(article.category);
    add(`${base}/${article.slug}`, article.updatedAt);
    add(base, article.updatedAt);
  }
  for (const event of events) {
    add(`/events/${event.slug}`, event.updatedAt);
    add("/events", event.updatedAt);
    if (event.status !== "upcoming") add("/results", event.updatedAt);
  }
  for (const snapshot of snapshots) {
    if (snapshot.fight.slug && !isPlaceholderFightSlug(snapshot.fight.slug)) {
      const modified = snapshot.fight.status === "completed" && snapshot.fight.updatedAt > snapshot.updatedAt
        ? snapshot.fight.updatedAt : snapshot.updatedAt;
      add(`/predictions/${snapshot.fight.event.slug}/${snapshot.fight.slug}`, modified);
      add("/predictions", modified);
      if (snapshot.fight.status === "completed") add("/predictions/accuracy", modified);
    }
  }
  if (rankingSnapshot && rankingSnapshot.fetchedAt > since) {
    add("/rankings", rankingSnapshot.fetchedAt);
    add("/champions", rankingSnapshot.fetchedAt);
    add("/russian-fighters", rankingSnapshot.fetchedAt);
    for (const group of rankingSnapshot.groups) {
      const division = findRankingDivision(group.title);
      if (division) add(`/rankings/${division.slug}`, rankingSnapshot.fetchedAt);
    }
  }
  if (includeFighters) {
    const profile = (slug: string | undefined, date: Date) => {
      if (slug && !looksLikeLowQualitySlug(slug) && !isPlaceholderFightSlug(slug)) add("/fighters/" + slug, date);
    };
    const fights = await prisma.fight.findMany({
      where: {
        event: { promotion: { slug: "ufc" } },
        OR: [
          { status: "scheduled", createdAt: { gt: since }, event: { status: "upcoming", date: { gte: since } } },
          { status: "scheduled", event: { status: "upcoming", date: { gte: since, lte: new Date(Date.now() + 3 * 86400000) } } },
          { status: "completed", resultType: { not: null }, event: { date: { gte: since } } }
        ]
      },
      select: { createdAt: true, updatedAt: true, status: true, slug: true,
        predictionSnapshot: { select: { updatedAt: true } },
        fighterA: { select: { slug: true } }, fighterB: { select: { slug: true } } }
    });
    for (const fight of fights) {
      if (isPlaceholderFightSlug(fight.slug)) continue;
      // Коэффициенты меняют updatedAt даже без изменений состава пары.
      const date = fight.status === "scheduled" ? fight.predictionSnapshot?.updatedAt ?? fight.createdAt : fight.updatedAt;
      profile(fight.fighterA.slug, date);
      profile(fight.fighterB.slug, date);
    }
    const changed = rankingSnapshot?.sourceUpdatedAt;
    if (rankingSnapshot && changed && changed > since && changed <= new Date()) {
      const links = await getUfcOfficialRankingLinks();
      for (const group of rankingSnapshot.groups) {
        if (isPoundForPoundRankingGroup(group.title)) continue;
        for (const row of group.rows) {
          if (!parseRankChange(row.badge)) continue;
          const link = links.bySlug.get(row.officialSlug.toLowerCase()) ?? links.byName.get(row.name.toLowerCase());
          profile(link?.localSlug, changed);
        }
      }
    }
  }
  if (pages.size > 0) {
    add("", new Date(Math.max(...[...pages.values()].map((date) => date.getTime()))));
  }

  return [...pages].map(([path, lastModified]) => ({ path, lastModified }));
}
