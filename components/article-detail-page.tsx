import type { ArticleCategory } from "@prisma/client";
import type { Metadata } from "next";
import { Fragment } from "react";
import Image from "next/image";
import Link from "next/link";
import { buildPairSlug } from "@/lib/compare-pairs";
import { isPlaceholderFightSlug } from "@/lib/sitemap-entries";
import { notFound, permanentRedirect } from "next/navigation";

import { AdSlot } from "@/components/ad-slot";
import { ArticleFollowup } from "@/components/article-followup";
import "./article-followup.css";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { JsonLd } from "@/components/json-ld";
import { prepareArticleIntro } from "@/lib/article-intro";
import { getArticleRouteBase, resolveMovedArticlePath } from "@/lib/article-routes";
import { ArticleCard } from "@/components/cards";
import { selectArticleFights } from "@/lib/article-fights";
import { getArticlePageData, getPredictionFightsForFighters, getRelatedArticles, getScheduleHubData } from "@/lib/db";
import { getArticleFollowup } from "@/lib/db/article-followup";
import { segmentFighterMentions } from "@/lib/fighter-mentions";
import { formatArticleTagLabel } from "@/lib/display";
import { isPickPending, pickPendingText } from "@/lib/event-picks";
import { buildNearbyEvents } from "@/lib/event-schedule";
import { buildEventSeoName } from "@/lib/event-seo";
import { getDisplayImageUrl } from "@/lib/image-proxy";
import { getLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/locale-config";
import { ShareButtons } from "@/components/share-buttons";
import { buildLocaleAlternates, localizePath } from "@/lib/locale-path";
import { clampDescription, ogImageUrl } from "@/lib/seo";
import { buildTrailBreadcrumbJsonLd, buildPublisherJsonLd } from "@/lib/structured-data";
import { getSiteUrl } from "@/lib/site";

function splitIntoParagraphs(text: string) {
  const normalized = text
    .replace(/\r/g, "")
    .replace(/\*\*/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const explicitParagraphs = normalized
    .split(/\n\s*\n+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (explicitParagraphs.length > 1) {
    return explicitParagraphs;
  }

  const sentences = normalized
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (sentences.length <= 3) {
    return [normalized];
  }

  const chunks: string[] = [];
  for (let index = 0; index < sentences.length; index += 3) {
    chunks.push(sentences.slice(index, index + 3).join(" "));
  }

  return chunks;
}

function getSectionLabels(category: ArticleCategory, locale: "ru" | "en") {
  if (locale === "ru") {
    switch (category) {
      case "analysis":
        return { index: "Аналитика", listName: "Аналитические материалы UFC" };
      case "interview":
        return { index: "Интервью", listName: "Интервью и прямая речь UFC" };
      default:
        return { index: "Новости", listName: "Новости UFC" };
    }
  }

  switch (category) {
    case "analysis":
      return { index: "Analysis", listName: "UFC analysis" };
    case "interview":
      return { index: "Interviews", listName: "UFC interviews" };
    default:
      return { index: "News", listName: "UFC news" };
  }
}

// Ищем тот же slug без привязки к рубрике: если материал нашёлся, значит он
// переехал, и старый адрес должен отдать 308 на новый вместо 404.
async function redirectMovedArticle(slug: string, category: ArticleCategory, locale: Locale) {
  const moved = await getArticlePageData(slug);

  if (!moved) {
    return;
  }

  const path = resolveMovedArticlePath(category, moved.category, moved.slug);

  if (path) {
    permanentRedirect(localizePath(path, locale));
  }
}

export async function generateArticlePageMetadata(
  slug: string,
  category: "news" | "analysis" | "interview"
): Promise<Metadata> {
  const locale = await getLocale();
  const article = await getArticlePageData(slug, category);

  if (!article) {
    // Тот же slug мог переехать в другую рубрику — тогда старый адрес ведёт на
    // новый, а не в 404. Редирект, как и notFound(), обязан сработать здесь:
    // метаданные считаются до того, как уйдёт 200 из loading-границы.
    await redirectMovedArticle(slug, category, locale);
    // notFound() here (not only in the page body) is what makes the response a real
    // HTTP 404: metadata resolves before streaming starts, while the page body runs
    // after the 200 shell has already been flushed through the loading boundary.
    notFound();
  }

  const articlePath = `${getArticleRouteBase(category)}/${article.slug}`;
  const description = clampDescription(article.excerpt);
  const ogImage = ogImageUrl(article.coverImageUrl);

  return {
    title: article.title,
    description,
    alternates: {
      ...buildLocaleAlternates(articlePath),
      canonical: localizePath(articlePath, locale)
    },
    openGraph: {
      type: "article",
      title: article.title,
      description,
      url: localizePath(articlePath, locale),
      publishedTime: article.publishedAt.toISOString(),
      modifiedTime: article.updatedAt.toISOString(),
      images: [
        {
          url: ogImage,
          alt: article.coverImageAlt || article.title
        }
      ]
    },
    twitter: {
      card: "summary_large_image",
      title: article.title,
      description,
      images: [ogImage]
    }
  };
}

// Абзац, целиком состоящий из прямой речи, выносим врезкой.
function isStandaloneQuote(paragraph: string) {
  return /^«[^«»]{40,}»[.!?]?$/.test(paragraph.trim());
}

export async function ArticleDetailPage({
  slug,
  category
}: {
  slug: string;
  category: "news" | "analysis" | "interview";
}) {
  const locale = await getLocale();
  const article = await getArticlePageData(slug, category);

  if (!article) {
    await redirectMovedArticle(slug, category, locale);
    notFound();
  }

  const intro = prepareArticleIntro(article.excerpt, article.sections);
  const bodySections = intro.sections.filter((section) => section.body.trim());
  const articleFighterIds = article.fighterMap.map(({ fighter }) => fighter.id);
  const [relatedArticles, fightCandidates, schedule, followup] = await Promise.all([
    getRelatedArticles({
      articleId: article.id,
      category,
      eventId: article.eventId,
      fighterIds: articleFighterIds
    }),
    getPredictionFightsForFighters(articleFighterIds),
    getScheduleHubData(),
    getArticleFollowup(article)
  ]);
  const followupBlock = followup ? <ArticleFollowup followup={followup} locale={locale} /> : null;
  // Следующий шаг для читателя новости. По Метрике (15.10–11.11.2026) из новостей
  // почти не уходят дальше по сайту: глубина 1,1 страницы, а у материала без
  // привязанных бойцов и турнира в боковой колонке не было ни одной полезной ссылки.
  const nextEvent = buildNearbyEvents("", schedule.upcoming, 1)[0] ?? null;
  const mentionsRussians = /росси[яйюие]|российск|россиян/i.test(
    `${article.title} ${article.excerpt} ${article.sections.map((section) => section.body).join(" ")}`
  );
  // Бои бойцов из материала со снапшотом прогноза: главная перекрёстная ссылка
  // из новостей на уникальный контент сайта.
  const articleFights = selectArticleFights(
    fightCandidates.map((fight) => ({ ...fight, eventDate: fight.event.date })),
    articleFighterIds
  );
  // Турнир, к которому ингест не привязал статью, восстанавливаем по ближайшему бою.
  const linkedEvent = article.event ?? articleFights.find((fight) => fight.status === "scheduled")?.event ?? null;

  const siteUrl = getSiteUrl().toString().replace(/\/$/, "");
  const articlePath = `${getArticleRouteBase(category)}/${article.slug}`;
  const articleUrl = `${siteUrl}${localizePath(articlePath, locale)}`;
  const articleImageUrl = ogImageUrl(article.coverImageUrl);
  const primarySource = article.sourceMap[0]?.source;
  const dateLocale = locale === "ru" ? "ru-RU" : "en-US";
  const formatDate = (date: Date) =>
    new Intl.DateTimeFormat(dateLocale, {
      dateStyle: "long",
      timeZone: "Europe/Moscow"
    }).format(date);
  const formatDateTime = (date: Date) =>
    new Intl.DateTimeFormat(dateLocale, {
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Moscow"
    }).format(date);
  // «Обновлено» показываем, только если материал правили заметно позже публикации.
  const showUpdated = article.updatedAt.getTime() - article.publishedAt.getTime() > 60 * 60 * 1000;
  const labels = getSectionLabels(category, locale);
  const rubric = [
    labels.index,
    ...article.tagMap.slice(0, 2).map(({ tag }) => formatArticleTagLabel(tag.slug || tag.label, locale))
  ].join(" · ");
  const breadcrumbItems = [
    { label: locale === "ru" ? "Главная" : "Home", href: "/" },
    { label: labels.index, href: getArticleRouteBase(category) },
    { label: article.title }
  ];
  const breadcrumbJsonLd = buildTrailBreadcrumbJsonLd(breadcrumbItems, { locale, siteUrl, currentUrl: articleUrl });
  const articleJsonLd = {
    "@context": "https://schema.org",
    "@type": category === "news" ? "NewsArticle" : "Article",
    headline: article.title,
    description: article.excerpt,
    image: [articleImageUrl],
    datePublished: article.publishedAt.toISOString(),
    dateModified: article.updatedAt.toISOString(),
    mainEntityOfPage: articleUrl,
    articleSection: labels.listName,
    author: {
      "@type": "Organization",
      name: "FightBase Media",
      url: `${siteUrl}/ru`
    },
    publisher: buildPublisherJsonLd(siteUrl),
    keywords: article.tagMap.map(({ tag }) => formatArticleTagLabel(tag.slug || tag.label, locale))
  };

  return (
    <main className="container">
      <JsonLd data={breadcrumbJsonLd} />
      <JsonLd data={articleJsonLd} />
      <Breadcrumbs items={breadcrumbItems} locale={locale} />
      <section className="article-layout">
        <article className="article-main">
          <header className="article-head">
            <p className="article-rubric">{rubric}</p>
            <h1>{article.title}</h1>
            {intro.lead ? <p className="article-lead">{intro.lead}</p> : null}
            <p className="article-meta">
              <time dateTime={article.publishedAt.toISOString()}>{formatDateTime(article.publishedAt)}</time>
              {showUpdated ? (
                <span>
                  {locale === "ru" ? "обновлено " : "updated "}
                  <time dateTime={article.updatedAt.toISOString()}>{formatDateTime(article.updatedAt)}</time>
                </span>
              ) : null}
              {primarySource ? (
                <span>
                  {locale === "ru" ? "по материалу " : "via "}
                  <a href={primarySource.url} target="_blank" rel="noopener noreferrer">
                    {primarySource.label}
                  </a>
                </span>
              ) : null}
            </p>
          </header>

          {article.coverImageUrl ? (
            <figure className="article-figure">
              <div className="article-cover-shell article-cover-shell--hero">
                <Image
                  src={getDisplayImageUrl(article.coverImageUrl)}
                  alt={article.coverImageAlt || article.title}
                  fill
                  priority
                  className="article-cover-image"
                  sizes="(max-width: 760px) 100vw, 680px"
                />
              </div>
            </figure>
          ) : null}

          <AdSlot placement="articleInline" locale={locale} />

          <div className="article-body">
            {!bodySections.length && intro.lead ? followupBlock : null}
            {(() => {
              const mentionFighters = article.fighterMap.map(({ fighter }) => ({
                slug: fighter.slug,
                name: fighter.name,
                nameRu: fighter.nameRu
              }));
              const linkedFighters = new Set<string>();

              return bodySections.map((section, sectionIndex) => (
                <div key={section.id} className="article-section">
                  {section.heading && section.heading !== "AI draft" ? <h2>{section.heading}</h2> : null}
                  {splitIntoParagraphs(section.body).map((paragraph, index) => (
                    <Fragment key={`${section.id}-${index}`}>
                      {isStandaloneQuote(paragraph) ? (
                        <blockquote>{paragraph.replace(/^«|»[.!?]?$/g, "")}</blockquote>
                      ) : (
                        <p>
                          {segmentFighterMentions(paragraph, mentionFighters, linkedFighters).map((segment, segmentIndex) =>
                            segment.type === "fighter" ? (
                              <Link
                                key={`${section.id}-${index}-${segmentIndex}`}
                                href={localizePath(`/fighters/${segment.slug}`, locale)}
                              >
                                {segment.value}
                              </Link>
                            ) : (
                              segment.value
                            )
                          )}
                        </p>
                      )}
                      {sectionIndex === 0 && index === 0 ? followupBlock : null}
                    </Fragment>
                  ))}
                </div>
              ));
            })()}
          </div>

          {articleFights.length > 0 ? (
            <div className="article-picks" aria-label={locale === "ru" ? "Прогнозы на бои из материала" : "Picks for fights in this story"}>
              <h3>{locale === "ru" ? "Прогноз FightBase на этот бой" : "FightBase pick for this fight"}</h3>
              <ul>
                {articleFights.map((fight) => {
                  const displayName = (fighter: { name: string; nameRu: string | null }) =>
                    (locale === "ru" ? fighter.nameRu : null) ?? fighter.name;
                  const snapshot = fight.predictionSnapshot;
                  const pickFighter =
                    snapshot?.aiPickFighterId === fight.fighterA.id
                      ? fight.fighterA
                      : snapshot?.aiPickFighterId === fight.fighterB.id
                        ? fight.fighterB
                        : null;
                  const pickPercent = pickFighter
                    ? pickFighter.id === fight.fighterA.id
                      ? snapshot?.percentA
                      : snapshot?.percentB
                    : null;
                  const winner =
                    fight.status === "completed"
                      ? fight.winnerFighterId === fight.fighterA.id
                        ? fight.fighterA
                        : fight.winnerFighterId === fight.fighterB.id
                          ? fight.fighterB
                          : null
                      : null;
                  const details = [
                    `${fight.event.name} · ${formatDate(fight.event.date)}`,
                    pickFighter
                      ? `${locale === "ru" ? "пик" : "pick"}: ${displayName(pickFighter)}${pickPercent ? ` (${pickPercent}%)` : ""}`
                      : isPickPending(fight)
                        ? pickPendingText(locale, "short")
                        : null,
                    fight.status === "completed"
                      ? `${locale === "ru" ? "итог" : "result"}: ${winner ? displayName(winner) : locale === "ru" ? "без победителя" : "no winner"}`
                      : null
                  ].filter(Boolean);
                  return (
                    <li key={fight.id}>
                      <Link href={localizePath(`/predictions/${fight.event.slug}/${fight.slug}`, locale)}>
                        {displayName(fight.fighterA)} — {displayName(fight.fighterB)}
                      </Link>
                      <span>{details.join(" · ")}</span>
                      {!isPlaceholderFightSlug(fight.slug) ? (
                        <Link href={localizePath(`/compare/${buildPairSlug(fight.fighterA.slug, fight.fighterB.slug)}`, locale)}>
                          {locale === "ru" ? "Сравнить бойцов" : "Compare fighters"}
                        </Link>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <ShareButtons url={articleUrl} title={article.title} locale={locale} />
        </article>

        <aside className="article-aside">
          <AdSlot placement="articleSidebar" locale={locale} />

          {article.fighterMap.length > 0 ? (
            <div className="aside-block">
              <h3>{locale === "ru" ? "Бойцы в материале" : "Fighters in this story"}</h3>
              <ul>
                {article.fighterMap.map(({ fighter }) => (
                  <li key={fighter.id}>
                    <Link href={localizePath(`/fighters/${fighter.slug}`, locale)}>
                      {(locale === "ru" ? fighter.nameRu : null) ?? fighter.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {linkedEvent ? (
            <div className="aside-block">
              <h3>{locale === "ru" ? "Связанный турнир" : "Linked event"}</h3>
              <p>
                <Link href={localizePath(`/events/${linkedEvent.slug}`, locale)}>{linkedEvent.name}</Link>
              </p>
            </div>
          ) : null}

          <div className="aside-block">
            <h3>{locale === "ru" ? "Дальше в UFC" : "Next in the UFC"}</h3>
            <ul className="event-side-list">
              {nextEvent ? (
                <li>
                  {locale === "ru" ? "Ближайший турнир: " : "Next event: "}
                  <Link href={localizePath(`/events/${nextEvent.event.slug}`, locale)}>
                    {locale === "ru" && nextEvent.mainFight
                      ? buildEventSeoName(nextEvent.event.name, {
                          a: { slug: nextEvent.mainFight.fighterA.slug, name: nextEvent.mainFight.fighterA.nameRu ?? nextEvent.mainFight.fighterA.name },
                          b: { slug: nextEvent.mainFight.fighterB.slug, name: nextEvent.mainFight.fighterB.nameRu ?? nextEvent.mainFight.fighterB.name }
                        })
                      : nextEvent.event.name}
                  </Link>
                  <span className="table-note">
                    {" · "}
                    {new Intl.DateTimeFormat(dateLocale, { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(nextEvent.event.date))}
                    {nextEvent.picksReady > 0
                      ? locale === "ru"
                        ? ` · готово прогнозов: ${nextEvent.picksReady}`
                        : ` · picks ready: ${nextEvent.picksReady}`
                      : ""}
                  </span>
                </li>
              ) : null}
              <li>
                <Link href={localizePath("/predictions", locale)}>
                  {locale === "ru" ? "Прогнозы на ближайшие бои" : "Picks for upcoming fights"}
                </Link>
              </li>
              <li>
                <Link href={localizePath("/rankings", locale)}>{locale === "ru" ? "Рейтинг UFC на сегодня" : "UFC rankings today"}</Link>
              </li>
              {mentionsRussians && locale === "ru" ? (
                <li>
                  <Link href={localizePath("/russian-fighters", locale)}>Российские бойцы UFC</Link>
                </li>
              ) : null}
              <li>
                <Link href={localizePath("/events", locale)}>{locale === "ru" ? "Расписание турниров" : "Event schedule"}</Link>
              </li>
            </ul>
          </div>

          {article.sourceMap.length > 1 ? (
            <div className="aside-block">
              <h3>{locale === "ru" ? "Источники" : "Sources"}</h3>
              <ul className="event-side-list">
                {article.sourceMap.map(({ source }) => (
                  <li key={source.id}>
                    <a href={source.url} target="_blank" rel="noopener noreferrer">
                      {source.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      </section>

      {relatedArticles.length > 0 ? (
        <section className="section stack" aria-label={locale === "ru" ? "Читайте также" : "Read next"}>
          <div className="section-head">
            <div className="section-head-copy">
              <h2>{locale === "ru" ? "Читайте также" : "Read next"}</h2>
            </div>
          </div>
          <div className="story-grid">
            {relatedArticles.map((related) => (
              <ArticleCard key={related.id} article={related} locale={locale} />
            ))}
          </div>
        </section>
      ) : null}
    </main>
  );
}
