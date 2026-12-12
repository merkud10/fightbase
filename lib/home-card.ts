import { isPlaceholderFightSlug } from "@/lib/sitemap-entries";
import type { Locale } from "@/lib/locale-config";

type Bout = {
  slug: string | null;
  fighterA: { slug: string };
  fighterB: { slug: string };
  predictionSnapshot: unknown;
};

export function hasNamedOpponents(fight: Bout) {
  return [fight.fighterA.slug, fight.fighterB.slug].every((slug) => slug && !isPlaceholderFightSlug(slug));
}

export function homePredictionPath(eventSlug: string, fight: Bout) {
  return fight.predictionSnapshot && fight.slug?.trim() && !isPlaceholderFightSlug(fight.slug) && hasNamedOpponents(fight)
    ? `/predictions/${eventSlug}/${fight.slug}`
    : null;
}

export function boutCount(count: number, locale: Locale) {
  if (locale === "en") return `${count} ${count === 1 ? "fight" : "fights"}`;
  const form = new Intl.PluralRules("ru").select(count);
  return `${count} ${form === "one" ? "бой" : form === "few" ? "боя" : "боёв"}`;
}

export function timeUntilCard(target: number, now: number) {
  const total = Math.ceil((target - now) / 1000);
  if (!Number.isFinite(total) || total <= 0) return null;
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .map((part) => String(part).padStart(2, "0")).join(" : ");
}
