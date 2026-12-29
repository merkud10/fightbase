import Image from "next/image";
import { MetrikaInternalLink } from "@/components/metrika-goal-link";
import { CountryFlag } from "@/components/bout-faces";
import type { getFighterPageData } from "@/lib/db";
import { formatWeightClass, getDisplayName, getFighterInitials, isUsablePhoto } from "@/lib/display";
import { fightOutcome } from "@/lib/fighter-profile";
import type { FighterRanking } from "@/lib/fighter-seo";
import { getDisplayImageUrl } from "@/lib/image-proxy";
import type { Locale } from "@/lib/locale-config";
import { localizePath } from "@/lib/locale-path";
import { findRankingDivision } from "@/lib/ranking-divisions";

type Profile = NonNullable<Awaited<ReturnType<typeof getFighterPageData>>>;

export function FighterPoster({ fighter, profileRecentFights, locale, ranking, country }:
  Pick<Profile, "fighter" | "profileRecentFights"> & {
    locale: Locale; ranking: FighterRanking | null; country: string;
  }
) {
  const ru = locale === "ru";
  const name = getDisplayName(fighter, locale);
  const longest = Math.max(...name.split(/\s+/).map(part => part.length));
  const division = findRankingDivision(ranking?.division || fighter.weightClass);
  const divisionName = formatWeightClass(ranking?.division || fighter.weightClass, locale);
  const rank = ranking?.champion ? (ru ? "Чемпион UFC" : "UFC champion")
    : ranking ? `#${ranking.rank} UFC` : fighter.promotion.shortName;
  const recent = profileRecentFights.slice(0, 5);
  const record = fighter.record.trim();
  const hasRecord = record && (recent.length > 0 || !/^0-0(?:-0)?$/.test(record));
  const photo = isUsablePhoto(fighter.photoUrl);
  return (
    <header className={photo ? "athlete-poster" : "athlete-poster athlete-no-photo"}>
      <div className="athlete-identity">
        <div className="athlete-division">
          {rank && <strong>{rank}</strong>}
          {division ? <MetrikaInternalLink goal="fighter_division_click" href={localizePath(`/rankings/${division.slug}`, locale)}>{divisionName} ↗</MetrikaInternalLink> : divisionName}
        </div>
        <h1 className={longest >= 12 ? "long-name" : undefined}>{name}</h1>
        {fighter.nickname && <p className="athlete-nickname">«{fighter.nickname}»</p>}
        {country && <p className="athlete-country"><CountryFlag country={fighter.country} />{country}</p>}
      </div>
      <div className="athlete-photo" aria-hidden="true">
        {photo ? (
          <Image src={getDisplayImageUrl(fighter.photoUrl)} alt="" fill priority sizes="(max-width: 640px) 55vw, 460px" />
        ) : getFighterInitials(name)}
      </div>
      {(hasRecord || recent.length > 0) && (
        <div className="athlete-strip">
          {hasRecord && <div><span>{ru ? "Рекорд" : "Record"}</span><b>{record}</b></div>}
          {recent.length > 0 && (
            <div>
              <span>{ru ? "Последние бои" : "Latest fights"}</span>
              <div className="athlete-form" role="group" aria-label={ru ? "От нового боя к старому" : "Newest fight first"}>
                {recent.map(fight => {
                  const outcome = fightOutcome(fight.result, locale);
                  const opponent = ru ? fight.opponentNameRu || fight.opponentName : fight.opponentName;
                  const label = `${outcome.label} · ${opponent}`;
                  return <a key={fight.id} href={`#bout-${fight.id}`} title={label} aria-label={label}
                    data-outcome={outcome.tone}>{outcome.mark}</a>;
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
