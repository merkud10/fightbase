import type { CuratedPair } from "@/lib/compare-curation";
import { buildPairSlug } from "@/lib/compare-pairs";
import { getBaseWeightClass } from "@/lib/display";
import { hasFighterSlug } from "@/lib/fighter-history-links";
import { fightOutcome } from "@/lib/fighter-profile";
import type { FighterRanking } from "@/lib/fighter-seo";
import { findRankingDivision } from "@/lib/ranking-divisions";
import { isPlaceholderFightSlug, looksLikeLowQualitySlug } from "@/lib/sitemap-entries";
import type { UfcOfficialRankingGroup } from "@/lib/ufc-rankings";

export type FighterPeersInput = {
  fighter: { slug: string; weightClass: string };
  ranking: FighterRanking | null;
  nextOpponentSlug?: string | null;
  profileRecentFights: readonly { opponentSlug: string | null; result: string }[];
};

type PeerSource = {
  groups: readonly UfcOfficialRankingGroup[];
  resolveSlug: (officialSlug: string, name: string) => string | null | undefined;
  pairs: readonly CuratedPair[];
};

type PeerProfile = {
  slug: string;
  name: string;
  nameRu: string | null;
  record: string;
  photoUrl: string | null;
  weightClass: string;
};

type Reason = "next" | "last" | "previous" | "champion" | "ranked";
type Comparison = { slug: string; pairSlug: string; reason: Reason; rank: number | null };

function divisionFor(title: string) {
  const division = findRankingDivision(getBaseWeightClass(title.replace(/’/g, "'")));
  return division?.poundForPound ? null : division;
}

function usable(slug: string | null | undefined): slug is string {
  return hasFighterSlug(slug) && !isPlaceholderFightSlug(slug) && /^[a-z0-9-]+$/.test(slug);
}

// В снимке UFC слаги могут быть локализованы. Даже у чемпиона берём только
// найденный местный профиль. Не склеиваем женский и мужской рейтинги или P4P.
export function planFighterPeers(input: FighterPeersInput, source: PeerSource) {
  const { fighter, ranking, nextOpponentSlug, profileRecentFights } = input;
  const division = divisionFor(ranking?.division || fighter.weightClass);
  const group = division && source.groups.find(item => divisionFor(item.title)?.slug === division.slug);
  const ranks = new Map<string, number>();
  if (group) {
    const rows = [{ ...group.champion, rank: 0 }, ...group.rows].sort((a, b) => a.rank - b.rank);
    for (const row of rows) {
      if (!row.name.trim() || !Number.isInteger(row.rank) || row.rank < 0 || row.rank > 15) continue;
      const slug = source.resolveSlug(row.officialSlug, row.name);
      if (usable(slug) && !ranks.has(slug)) ranks.set(slug, row.rank);
    }
  }
  const ranked = Array.from(ranks, ([slug, rank]) => ({ slug, rank, current: slug === fighter.slug }));
  const curated = new Set(source.pairs.filter(pair => pair.slugA === fighter.slug || pair.slugB === fighter.slug)
    .map(pair => pair.pairSlug));
  const comparisons: Comparison[] = [];
  function offer(slug: string | null | undefined, reason: Reason) {
    if (!usable(fighter.slug) || !usable(slug) || slug === fighter.slug || comparisons.some(item => item.slug === slug)) return;
    const pairSlug = buildPairSlug(fighter.slug, slug);
    // В списке пар имена сопоставляются по тексту («Гейджи» и «Гэтжи»
    // расходятся). Для двух участников одного рейтинга достаточно проверенных
    // адресов профилей. Для бойца вне рейтинга сохраняем отбор известных пар.
    const sameRanking = (reason === "champion" || reason === "ranked") &&
      ranks.has(fighter.slug) && ranks.has(slug) &&
      !looksLikeLowQualitySlug(fighter.slug) && !looksLikeLowQualitySlug(slug);
    if (reason !== "next" && reason !== "last" && !sameRanking && !curated.has(pairSlug)) return;
    comparisons.push({ slug, pairSlug, reason, rank: ranks.get(slug) ?? null });
  }

  offer(nextOpponentSlug, "next");
  const last = profileRecentFights[0];
  if (last && fightOutcome(last.result, "ru").tone !== "unknown") offer(last.opponentSlug, "last");
  const position = ranks.get(fighter.slug) ?? 0;
  const neighbors = [...ranked].sort((a, b) => Math.abs(a.rank - position) - Math.abs(b.rank - position));
  offer(ranked.find(item => item.rank === 0)?.slug, "champion");
  for (const row of neighbors) offer(row.slug, "ranked");
  for (const fight of profileRecentFights.slice(1, 5)) {
    if (fightOutcome(fight.result, "ru").tone !== "unknown") offer(fight.opponentSlug, "previous");
  }
  return { division, ranked, comparisons };
}

export function buildFighterPeers(plan: ReturnType<typeof planFighterPeers>, profiles: readonly PeerProfile[]) {
  const bySlug = new Map(profiles.filter(profile => profile.name.trim()).map(profile => [profile.slug, profile]));
  const rows = plan.ranked.flatMap(row => {
    const profile = bySlug.get(row.slug);
    return profile ? [{ ...profile, ...row }] : [];
  });
  // Сохраняем настоящее место и самого бойца даже у края таблицы и при пропусках.
  const center = rows.findIndex(row => row.current);
  const start = Math.max(0, Math.min(center - 2, rows.length - 5));
  const ranked = rows.length > 1 ? rows.slice(start, start + 5) : [];
  const comparisons = plan.comparisons.flatMap(item => {
    const profile = bySlug.get(item.slug);
    if (!profile) return [];
    // Исторические соперники могли сменить вес. Для участников снимка
    // приоритет у официального дивизиона, а не поля из старого профиля.
    const other = divisionFor(profile.weightClass);
    if (item.rank == null && plan.division && other &&
      other.slug.startsWith("womens-") !== plan.division.slug.startsWith("womens-")) return [];
    return [{ ...profile, ...item }];
  }).slice(0, 3);
  return { division: plan.division, ranked, comparisons };
}

export type FighterPeers = ReturnType<typeof buildFighterPeers>;
