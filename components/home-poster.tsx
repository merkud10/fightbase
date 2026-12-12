import Image from "next/image";
import Link from "next/link";
import { CardCountdown } from "@/components/card-countdown";
import { MetrikaInternalLink } from "@/components/metrika-goal-link";
import type { getHomePageData } from "@/lib/db";
import { formatEventLocation, formatWeightClass, getDisplayName, getFighterInitials, isUsablePhoto } from "@/lib/display";
import { surname } from "@/lib/event-seo";
import { formatCardTime } from "@/lib/event-time";
import { boutCount, hasNamedOpponents, homePredictionPath } from "@/lib/home-card";
import { getDisplayImageUrl } from "@/lib/image-proxy";
import type { Locale } from "@/lib/locale-config";
import { localizePath } from "@/lib/locale-path";

type HomeEvent = Awaited<ReturnType<typeof getHomePageData>>["events"][number];
type Bout = HomeEvent["fights"][number];

function Portraits({ fight, locale, hero = false }: { fight: Bout; locale: Locale; hero?: boolean }) {
  return (
    <div className="card-portraits" aria-hidden="true">
      {[fight.fighterA, fight.fighterB].map((fighter) => (
        <span key={fighter.id}>
          {isUsablePhoto(fighter.photoUrl) ? (
            <Image src={getDisplayImageUrl(fighter.photoUrl)} alt="" fill priority={hero}
              sizes={hero ? "(max-width: 640px) 100vw, 700px" : "240px"} />
          ) : getFighterInitials(getDisplayName(fighter, locale))}
        </span>
      ))}
    </div>
  );
}

export function HomePoster({ event, locale }: { event: HomeEvent; locale: Locale }) {
  const main = event.fights[0];
  if (!main || !hasNamedOpponents(main)) return null;
  const ru = locale === "ru";
  const card = localizePath(`/events/${event.slug}`, locale);
  const prediction = homePredictionPath(event.slug, main);
  const number = event.name.match(/^UFC\s+(\d+)\b/i)?.[1];
  const title = number ? `UFC ${number}` : event.name.split(":")[0];
  const date = new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", {
    day: "numeric", month: "long", timeZone: event.mainCardAt && ru ? "Europe/Moscow" : "UTC"
  }).format(event.mainCardAt ?? event.date);
  const city = formatEventLocation(event.city, event.venue, locale).split(/[·,]/)[0]?.trim();
  const first = surname(getDisplayName(main.fighterA, locale));
  const second = surname(getDisplayName(main.fighterB, locale));
  const others = event.fights.slice(1).filter(hasNamedOpponents).slice(0, 3);

  return (
    <>
      <section className="fight-poster" aria-label={event.name}>
        <div className="poster-art" aria-hidden="true">
          <span>{number || "UFC"}</span>
          <Portraits fight={main} locale={locale} hero />
        </div>
        <div className="container poster-content">
          <div className="poster-label">
            <Link href={card}>{title}</Link>
            {main.isMainEvent ? (ru ? "Главный бой" : "Main event") : formatWeightClass(main.weightClass, locale)}
          </div>
          <h1 className={Math.max(first.length, second.length) > 10 ? "long-pair" : undefined}>
            {first}<br /> <em>VS</em> {second}
          </h1>
          <div className="poster-meta">
            <span>{date}</span>
            {event.mainCardAt && <span>{formatCardTime(event.mainCardAt, locale)} {ru ? "МСК" : "UTC"}</span>}
            {city && <span>{city}</span>}
          </div>
          <div className="poster-actions">
            <MetrikaInternalLink href={card} goal="home_event_click">
              {ru ? "Кард турнира" : "Fight card"} <span aria-hidden="true">→</span>
            </MetrikaInternalLink>
            {prediction && (
              <MetrikaInternalLink href={localizePath(prediction, locale)} goal="home_prediction_click">
                {ru ? "Прогноз на бой" : "Fight prediction"}
              </MetrikaInternalLink>
            )}
          </div>
          {event.mainCardAt && <CardCountdown target={event.mainCardAt.getTime()} label={ru ? "До главного карда" : "Main card starts in"} />}
        </div>
      </section>
      {others.length > 0 && (
        <section className="container poster-bouts">
          <div className="poster-heading">
            <h2>{ru ? "Бои турнира" : "On the card"}</h2>
            <Link href={card}>{ru ? "Весь кард" : "Full card"} · {boutCount(event.fights.length, locale)} →</Link>
          </div>
          <div className="poster-grid">
            {others.map((fight) => {
              const path = homePredictionPath(event.slug, fight);
              return (
                <MetrikaInternalLink key={fight.id} href={path ? localizePath(path, locale) : card}
                  goal={path ? "home_prediction_click" : "home_event_click"} className="poster-bout">
                  <div className="bout-art">
                    <Portraits fight={fight} locale={locale} />
                    <em aria-hidden="true">VS</em>
                  </div>
                  <div className="bout-copy">
                    {surname(getDisplayName(fight.fighterA, locale))} — {surname(getDisplayName(fight.fighterB, locale))}
                    <small>{formatWeightClass(fight.weightClass, locale)}</small>
                  </div>
                </MetrikaInternalLink>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
