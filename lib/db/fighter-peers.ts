import { buildFighterPeers, planFighterPeers, type FighterPeersInput } from "@/lib/fighter-peers";
import { prisma } from "@/lib/prisma";
import { getCuratedComparisonPairs } from "./comparison";
import { getUfcOfficialRankingLinks } from "./fighters";
import { getUfcRankingSnapshot } from "./rankings";

export async function getFighterPeers(input: FighterPeersInput) {
  const [snapshot, links, pairs] = await Promise.all([
    getUfcRankingSnapshot(), getUfcOfficialRankingLinks(), getCuratedComparisonPairs()
  ]);
  const plan = planFighterPeers(input, {
    groups: snapshot?.groups ?? [],
    resolveSlug: (slug, name) => links.bySlug.get(slug.toLowerCase())?.localSlug ?? links.byName.get(name.toLowerCase())?.localSlug,
    pairs
  });
  // Только один дивизион и реальные соперники, без загрузки профилей всех пар.
  const slugs = [...new Set([...plan.ranked, ...plan.comparisons].map(item => item.slug))];
  const profiles = slugs.length ? await prisma.fighter.findMany({
    where: { slug: { in: slugs } },
    select: { slug: true, name: true, nameRu: true, photoUrl: true, record: true, weightClass: true }
  }) : [];
  return buildFighterPeers(plan, profiles);
}
