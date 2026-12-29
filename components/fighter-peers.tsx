import Image from "next/image";

import { MetrikaInternalLink } from "@/components/metrika-goal-link";
import { getDisplayName, getFighterInitials, isUsablePhoto } from "@/lib/display";
import type { FighterPeers } from "@/lib/fighter-peers";
import { getDisplayImageUrl } from "@/lib/image-proxy";
import type { Locale } from "@/lib/locale-config";
import { localizePath } from "@/lib/locale-path";
import "./fighter-peers.css";

type Props = { peers: FighterPeers; locale: Locale };
type Comparison = FighterPeers["comparisons"][number];

function Face({ name, photo }: { name: string; photo: string | null }) {
  const src = getDisplayImageUrl(photo);
  return (
    <span className="peer-face" aria-hidden="true">
      {isUsablePhoto(photo) && /^\/(?!\/)/.test(src)
        ? <Image src={src} alt="" width={76} height={88} loading="lazy" />
        : getFighterInitials(name)}
    </span>
  );
}

function RecordLabel({ record }: { record: string }) {
  const value = record.trim();
  if (!value || /^0-0(?:-0)?$/.test(value)) return null;
  return <span className="peer-record">{value}</span>;
}

function reasonLabel(item: Comparison, ru: boolean, women: boolean) {
  switch (item.reason) {
    case "next": return ru ? "Следующий бой" : "Next fight";
    case "last": return ru ? "Последний бой" : "Last fight";
    case "previous": return ru ? "Встречались ранее" : "Previous opponent";
    case "champion": return ru ? (women ? "Чемпионка дивизиона" : "Чемпион дивизиона") : "Division champion";
    case "ranked": return ru ? `№${item.rank} в дивизионе` : `#${item.rank} in the division`;
  }
}

export function FighterComparisons({ peers, locale }: Props) {
  if (!peers.comparisons.length) return null;
  const ru = locale === "ru";
  const women = Boolean(peers.division?.slug.startsWith("womens-"));
  return (
    <section className="peer-comparisons" id="fighter-compare" tabIndex={-1} aria-labelledby="peer-comparison-heading">
      <h2 id="peer-comparison-heading">{ru ? "Сравнить бойцов" : "Compare fighters"}</h2>
      <div className="peer-matchups">
        {peers.comparisons.map(item => {
          const name = getDisplayName(item, locale);
          return (
            <MetrikaInternalLink key={item.pairSlug} className="peer-matchup" goal="fighter_compare_click"
              href={localizePath(`/compare/${item.pairSlug}`, locale)}>
              <Face name={name} photo={item.photoUrl} />
              <span className="peer-summary">
                <span className="peer-reason">{reasonLabel(item, ru, women)}</span>
                <strong>{name}</strong>
                <RecordLabel record={item.record} />
              </span>
              <span className="peer-action">{ru ? "Сравнить" : "Compare"} <span aria-hidden="true">→</span></span>
            </MetrikaInternalLink>
          );
        })}
      </div>
    </section>
  );
}

export function FighterDivision({ peers, locale }: Props) {
  const { division, ranked } = peers;
  if (!division || !ranked.length) return null;
  const ru = locale === "ru";
  const champion = ru ? (division.slug.startsWith("womens-") ? "Чемпионка" : "Чемпион") : "Champion";
  return (
    <section className="peer-division" id="fighter-division" tabIndex={-1} aria-labelledby="peer-ranking-heading">
      <h2 id="peer-ranking-heading">
        {ru ? "Рейтинг UFC" : "UFC rankings"}
        <span>{ru ? division.ruTitle : division.enTitle}</span>
      </h2>
      <ul>
        {ranked.map(item => {
          const name = getDisplayName(item, locale);
          const content = (
            <>
              <span className="peer-position">
                {item.rank ? `#${item.rank}` : (
                  <>
                    <span className="sr-only">{champion}</span>
                    <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
                      <path d="M2 5l5 4 5-6 5 6 5-4-3 12H5zm3 14h14v2H5z" />
                    </svg>
                  </>
                )}
              </span>
              <Face name={name} photo={item.photoUrl} />
              <strong>{name}</strong>
              <RecordLabel record={item.record} />
            </>
          );
          return (
            <li key={item.slug}>
              {item.current ? <div className="peer-row" aria-current="page">{content}</div> : (
                <MetrikaInternalLink className="peer-row" goal="fighter_peer_click" href={localizePath(`/fighters/${item.slug}`, locale)}>
                  {content}
                </MetrikaInternalLink>
              )}
            </li>
          );
        })}
      </ul>
      <MetrikaInternalLink className="peer-all" goal="fighter_division_click" href={localizePath(`/rankings/${division.slug}`, locale)}>
        {ru ? "Весь рейтинг дивизиона" : "Full division rankings"} <span aria-hidden="true">→</span>
      </MetrikaInternalLink>
    </section>
  );
}
