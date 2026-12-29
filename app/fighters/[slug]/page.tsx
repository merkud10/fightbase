
import type { Metadata } from "next";
import "./profile.css";
import Link from "next/link";
import { hasFighterSlug } from "@/lib/fighter-history-links";
import { notFound, permanentRedirect } from "next/navigation";

export const revalidate = 3600;

import { Breadcrumbs } from "@/components/breadcrumbs";
import { buildFighterStatRows, FighterLastFight, FighterNextFight, FighterWhereNext } from "@/components/fighter-next-fight";
import { FighterComparisons, FighterDivision } from "@/components/fighter-peers";
import { FighterStories } from "@/components/fighter-stories";
import { MetrikaInternalLink } from "@/components/metrika-goal-link";
import { JsonLd } from "@/components/json-ld";
import { FighterPoster } from "@/components/fighter-poster";
import { boutDate } from "@/lib/bout-seo";
import { currentRun, fightOutcome, winBreakdown } from "@/lib/fighter-profile";
import { getArticleHref } from "@/lib/article-routes";
import { getFighterPageData, getUfcOfficialRankingLinks, getUfcRankingSnapshot, resolveFighterSlugAlias } from "@/lib/db";
import { buildFighterSeo, findFighterRanking } from "@/lib/fighter-seo";
import { getFighterPeers } from "@/lib/db/fighter-peers";
import { getFighterStories } from "@/lib/db/fighter-stories";
import { formatFightMethod, formatWeightClass, getDisplayName } from "@/lib/display";
import { getLocale } from "@/lib/i18n";
import { buildLocaleAlternates, localizePath } from "@/lib/locale-path";
import { ogImageUrl } from "@/lib/seo";
import { getSiteUrl } from "@/lib/site";
import { buildTrailBreadcrumbJsonLd } from "@/lib/structured-data";

const countryLocaleMap: Record<string, { ru: string; en: string }> = {
  "США": { ru: "США", en: "United States" },
  "Россия": { ru: "Россия", en: "Russia" },
  "Румыния": { ru: "Румыния", en: "Romania" },
  "Бразилия": { ru: "Бразилия", en: "Brazil" },
  "Сингапур": { ru: "Сингапур", en: "Singapore" },
  "Казахстан": { ru: "Казахстан", en: "Kazakhstan" },
  "Китай": { ru: "Китай", en: "China" },
  "Грузия": { ru: "Грузия", en: "Georgia" },
  "Великобритания": { ru: "Великобритания", en: "United Kingdom" },
  "Англия": { ru: "Англия", en: "England" },
  "Ирландия": { ru: "Ирландия", en: "Ireland" },
  "Франция": { ru: "Франция", en: "France" },
  "Япония": { ru: "Япония", en: "Japan" },
  "ЮАР": { ru: "ЮАР", en: "South Africa" },
  "Нидерланды": { ru: "Нидерланды", en: "Netherlands" },
  "Испания": { ru: "Испания", en: "Spain" },
  "Армения": { ru: "Армения", en: "Armenia" },
  "Канада": { ru: "Канада", en: "Canada" },
  "Эквадор": { ru: "Эквадор", en: "Ecuador" },
  "Украина": { ru: "Украина", en: "Ukraine" },
  "Узбекистан": { ru: "Узбекистан", en: "Uzbekistan" },
  "Кыргызстан": { ru: "Кыргызстан", en: "Kyrgyzstan" },
  "Мексика": { ru: "Мексика", en: "Mexico" },
  "Филиппины": { ru: "Филиппины", en: "Philippines" },
  "Таиланд": { ru: "Таиланд", en: "Thailand" },
  "Южная Корея": { ru: "Южная Корея", en: "South Korea" },
  "Швеция": { ru: "Швеция", en: "Sweden" },
  "Норвегия": { ru: "Норвегия", en: "Norway" },
  "Польша": { ru: "Польша", en: "Poland" },
  "Чехия": { ru: "Чехия", en: "Czechia" },
  "Беларусь": { ru: "Беларусь", en: "Belarus" },
  "Германия": { ru: "Германия", en: "Germany" },
  "Швейцария": { ru: "Швейцария", en: "Switzerland" },
  "Австралия": { ru: "Австралия", en: "Australia" },
  "Новая Зеландия": { ru: "Новая Зеландия", en: "New Zealand" },
  "Израиль": { ru: "Израиль", en: "Israel" },
  "Италия": { ru: "Италия", en: "Italy" },
  "Турция": { ru: "Турция", en: "Turkey" },
  "Камерун": { ru: "Камерун", en: "Cameroon" },
  "Нигерия": { ru: "Нигерия", en: "Nigeria" },
  "Перу": { ru: "Перу", en: "Peru" },
  "Молдова": { ru: "Молдова", en: "Moldova" },
  "Тайвань": { ru: "Тайвань", en: "Taiwan" },
  "ОАЭ": { ru: "ОАЭ", en: "United Arab Emirates" },
  "Австрия": { ru: "Австрия", en: "Austria" },
  "Болгария": { ru: "Болгария", en: "Bulgaria" },
  "Дания": { ru: "Дания", en: "Denmark" },
  "Чили": { ru: "Чили", en: "Chile" },
  "Колумбия": { ru: "Колумбия", en: "Colombia" },
  "Куба": { ru: "Куба", en: "Cuba" },
  "Сенегал": { ru: "Сенегал", en: "Senegal" }
};

function formatDate(date: Date | string, locale: "ru" | "en") {
  return new Date(date).toLocaleDateString(locale === "ru" ? "ru-RU" : "en-US");
}

function formatVitalNumber(value: number, suffix: string, locale: "ru" | "en") {
  if (!value) {
    return locale === "ru" ? "Нет данных" : "No data";
  }

  return `${value} ${suffix}`;
}

function ordinalRoundToRu(value: string) {
  return value
    .replace(/\bfirst\b/i, "первом")
    .replace(/\bsecond\b/i, "втором")
    .replace(/\bthird\b/i, "третьем")
    .replace(/\bfourth\b/i, "четвертом")
    .replace(/\bfifth\b/i, "пятом");
}

function translateFightMethod(method: string | null | undefined, locale: "ru" | "en") {
  const value = String(method || "").trim();
  if (!value || locale !== "ru") {
    return value;
  }

  if (/^Decision - Unanimous$/i.test(value)) return "Решение судей - единогласное";
  if (/^Decision - Split$/i.test(value)) return "Решение судей - раздельное";
  if (/^Decision - Majority$/i.test(value)) return "Решение судей - большинством";
  if (/^KO\/TKO$/i.test(value)) return "KO/TKO";
  if (/^Submission$/i.test(value)) return "Сабмишен";
  if (/^Strikes$/i.test(value)) return "Остановка ударами";
  if (/^rear naked choke$/i.test(value)) return "Удушение сзади";
  if (/^armbar$/i.test(value)) return "Армбар";
  if (/^arm.?triangle choke$/i.test(value)) return "Треугольник руками";
  if (/^brabo choke$/i.test(value)) return "Брабо-чоук";
  if (/^guillotine choke$/i.test(value)) return "Гильотина";
  if (/^kimura$/i.test(value)) return "Кимура";
  if (/^americana$/i.test(value)) return "Американа";
  if (/^triangle choke$/i.test(value)) return "Треугольник";
  if (/^d'arce choke$/i.test(value)) return "Дарс-чоук";
  if (/^anaconda choke$/i.test(value)) return "Анаконда";
  if (/^north.south choke$/i.test(value)) return "Удушение север-юг";
  if (/^ezekiel choke$/i.test(value)) return "Удушение Иезекииля";
  if (/^peruvian necktie$/i.test(value)) return "Перуанский галстук";
  if (/^von flue choke$/i.test(value)) return "Удушение Фон Флю";
  if (/^heel hook$/i.test(value)) return "Хил-хук";
  if (/^kneebar$/i.test(value)) return "Нибар";
  if (/^calf slicer$/i.test(value)) return "Кэлф-слайсер";
  if (/^neck crank$/i.test(value)) return "Шейный кранк";
  if (/^gogoplata$/i.test(value)) return "Гогоплата";
  if (/^twister$/i.test(value)) return "Твистер";
  if (/^bulldog choke$/i.test(value)) return "Бульдог-чоук";
  if (/^inverted triangle choke$/i.test(value)) return "Обратный треугольник";
  if (/^TKO \(Doctor.?s? stoppage\)$/i.test(value)) return "TKO (остановка врачом)";
  if (/^TKO \(punches\)$/i.test(value)) return "TKO (удары руками)";
  if (/^TKO \(elbows\)$/i.test(value)) return "TKO (удары локтями)";
  if (/^TKO \(body kick\)$/i.test(value)) return "TKO (удар ногой в корпус)";
  if (/^TKO \(head kick\)$/i.test(value)) return "TKO (удар ногой в голову)";
  if (/^TKO \(knee\)$/i.test(value)) return "TKO (удар коленом)";
  if (/^KO \(punch\)$/i.test(value)) return "KO (удар)";
  if (/^KO \(head kick\)$/i.test(value)) return "KO (удар ногой в голову)";
  if (/^No Contest$/i.test(value)) return "Несостоявшийся бой";
  if (/^Draw$/i.test(value)) return "Ничья";

  const decisionMatch = value.match(/^(three|five)\s+round\s+(unanimous|split|majority)\s+decision$/i);
  if (decisionMatch) {
    const roundLabel = decisionMatch[1]!.toLowerCase() === "five" ? "пятираундовое" : "трехраундовое";
    const decisionType =
      decisionMatch[2]!.toLowerCase() === "split"
        ? "раздельное решение"
        : decisionMatch[2]!.toLowerCase() === "majority"
          ? "решение большинством"
          : "единогласное решение";
    return `${roundLabel} ${decisionType}`;
  }

  if (/strikes/i.test(value)) {
    return "Остановка ударами";
  }

  // Общий словарь и развёрнутые строки вида «three round technical decision».
  return formatFightMethod(value, locale);
}

function translateFightNote(note: string | null | undefined, locale: "ru" | "en", fighterName: string) {
  const value = String(note || "").trim();
  if (!value || locale !== "ru") {
    return value;
  }

  const surname = fighterName.split(/\s+/).filter(Boolean).slice(-1)[0] || fighterName;
  const escapedName = fighterName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedSurname = surname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fighterPattern = `(?:${escapedName}|${escapedSurname})`;

  const decisionWinMatch = value.match(
    new RegExp(`^${fighterPattern} won a (three|five) round (unanimous|split|majority) decision over (.+)$`, "i")
  );
  if (decisionWinMatch) {
    const rounds = decisionWinMatch[1]!.toLowerCase() === "five" ? "пятираундовым" : "трехраундовым";
    const decisionType =
      decisionWinMatch[2]!.toLowerCase() === "split"
        ? "раздельным решением"
        : decisionWinMatch[2]!.toLowerCase() === "majority"
          ? "решением большинством"
          : "единогласным решением";
    return `${fighterName} победил${/а$/i.test(fighterName) ? "а" : ""} ${decisionType} по итогам ${rounds} боя против ${decisionWinMatch[3]}.`;
  }

  const decisionLossMatch = value.match(
    new RegExp(`^${fighterPattern} lost a (three|five) round (unanimous|split|majority) decision to (.+)$`, "i")
  );
  if (decisionLossMatch) {
    const rounds = decisionLossMatch[1]!.toLowerCase() === "five" ? "пятираундового" : "трехраундового";
    const decisionType =
      decisionLossMatch[2]!.toLowerCase() === "split"
        ? "раздельным решением"
        : decisionLossMatch[2]!.toLowerCase() === "majority"
          ? "решением большинством"
          : "единогласным решением";
    return `${fighterName} проиграл${/а$/i.test(fighterName) ? "а" : ""} ${decisionType} по итогам ${rounds} боя против ${decisionLossMatch[3]}.`;
  }

  const strikeWinMatch = value.match(
    new RegExp(`^${fighterPattern} stopped (.+) via strikes at (\\d:\\d{2}) of the (first|second|third|fourth|fifth) round$`, "i")
  );
  if (strikeWinMatch) {
    return `${fighterName} остановил${/а$/i.test(fighterName) ? "а" : ""} ${strikeWinMatch[1]} ударами на отметке ${strikeWinMatch[2]} ${ordinalRoundToRu(strikeWinMatch[3]!)} раунда.`;
  }

  const submissionWinMatch = value.match(
    new RegExp(`^${fighterPattern} submitted (.+) via (.+) at (\\d:\\d{2}) of the (first|second|third|fourth|fifth) round$`, "i")
  );
  if (submissionWinMatch) {
    return `${fighterName} победил${/а$/i.test(fighterName) ? "а" : ""} ${submissionWinMatch[1]} приёмом ${translateFightMethod(
      submissionWinMatch[2]!,
      "ru"
    ).toLowerCase()} на отметке ${submissionWinMatch[3]} ${ordinalRoundToRu(submissionWinMatch[4]!)} раунда.`;
  }

  const stoppedLossMatch = value.match(
    new RegExp(`^${fighterPattern} was stopped by (.+) via (.+) at (\\d:\\d{2}) of the (first|second|third|fourth|fifth) round$`, "i")
  );
  if (stoppedLossMatch) {
    return `${fighterName} проиграл${/а$/i.test(fighterName) ? "а" : ""} ${stoppedLossMatch[1]} после остановки ${translateFightMethod(stoppedLossMatch[2]!, "ru").toLowerCase()} на отметке ${stoppedLossMatch[3]} ${ordinalRoundToRu(stoppedLossMatch[4]!)} раунда.`;
  }

  const submittedLossMatch = value.match(
    new RegExp(`^${fighterPattern} was submitted by (.+) via (.+) at (\\d:\\d{2}) of the (first|second|third|fourth|fifth) round$`, "i")
  );
  if (submittedLossMatch) {
    return `${fighterName} проиграл${/а$/i.test(fighterName) ? "а" : ""} ${submittedLossMatch[1]} приёмом ${translateFightMethod(submittedLossMatch[2]!, "ru").toLowerCase()} на отметке ${submittedLossMatch[3]} ${ordinalRoundToRu(submittedLossMatch[4]!)} раунда.`;
  }

  const genericLossMatch = value.match(
    new RegExp(`^${fighterPattern} lost(?: a)?(?: (three|five)-?round)?(?: (unanimous|split|majority))? ?decision to (.+)$`, "i")
  );
  if (genericLossMatch) {
    const roundLabel = genericLossMatch[1]
      ? genericLossMatch[1].toLowerCase() === "five"
        ? "пятираундового"
        : "трехраундового"
      : "судейского";
    const decisionType =
      genericLossMatch[2]?.toLowerCase() === "split"
        ? "раздельного решения"
        : genericLossMatch[2]?.toLowerCase() === "majority"
          ? "решения большинством"
          : "единогласного решения";
    return `${fighterName} проиграл${/а$/i.test(fighterName) ? "а" : ""} ${genericLossMatch[3]} по итогам ${roundLabel} ${decisionType}.`;
  }

  const genericMethodLossMatch = value.match(
    new RegExp(`^${fighterPattern} lost to (.+) via (.+) at (\\d:\\d{2}) of the (first|second|third|fourth|fifth) round$`, "i")
  );
  if (genericMethodLossMatch) {
    return `${fighterName} проиграл${/а$/i.test(fighterName) ? "а" : ""} ${genericMethodLossMatch[1]} после ${translateFightMethod(
      genericMethodLossMatch[2]!,
      "ru"
    ).toLowerCase()} на отметке ${genericMethodLossMatch[3]} ${ordinalRoundToRu(genericMethodLossMatch[4]!)} раунда.`;
  }

  return value;
}

function cleanOpponentName(value: string | null | undefined) {
  return String(value || "")
    .replace(/^by\s+/i, "")
    .trim();
}

function hasCyrillic(value: string | null | undefined) {
  return /[А-Яа-яЁё]/.test(String(value || ""));
}

function formatCountry(value: string | null | undefined, locale: "ru" | "en") {
  const normalized = String(value || "").trim();
  if (!normalized) {
    return "";
  }

  const direct = countryLocaleMap[normalized];
  if (direct) {
    return direct[locale];
  }

  const reverse = Object.values(countryLocaleMap).find((item) => item.en === normalized);
  if (reverse) {
    return reverse[locale];
  }

  return normalized;
}

function buildEnglishFighterBio(fighter: {
  name: string;
  nickname: string | null;
  country: string;
  weightClass: string;
  status: string;
  record: string;
  team: string;
  promotion?: { shortName?: string | null; name?: string | null } | null;
}) {
  const promotionLabel = fighter.promotion?.shortName || fighter.promotion?.name || "MMA";
  const parts = [
    `${fighter.name} is a professional ${promotionLabel} fighter competing at ${formatWeightClass(fighter.weightClass, "en").toLowerCase()}.`
  ];

  if (fighter.nickname) {
    parts.push(`Known by the nickname "${fighter.nickname}".`);
  }

  if (fighter.record && !/^0-0(?:-0)?$/.test(fighter.record.trim())) {
    parts.push(`Career record: ${fighter.record}.`);
  }

  if (fighter.country && !hasCyrillic(fighter.country) && !/^unknown$/i.test(fighter.country.trim())) {
    parts.push(`Represents ${fighter.country}.`);
  }

  if (fighter.team && !hasCyrillic(fighter.team) && !/^unknown$/i.test(fighter.team.trim())) {
    parts.push(`Fight team: ${fighter.team}.`);
  }

  if (fighter.status === "champion") {
    parts.push("Current divisional champion.");
  } else if (fighter.status === "prospect") {
    parts.push("Considered one of the notable prospects in the division.");
  } else if (fighter.status === "retired") {
    parts.push("Currently listed outside active competition.");
  }

  return parts.join(" ");
}

// Заголовок, описание и строка под именем — под запрос-имя из поиска: рекорд,
// позиция в рейтинге, страна, возраст, ближайший или последний бой.
// Профиль склеили с дублем — старый адрес ведём на живой профиль.
async function redirectMergedFighter(slug: string, locale: "ru" | "en") {
  const target = await resolveFighterSlugAlias(slug);
  if (target) {
    permanentRedirect(localizePath(`/fighters/${target}`, locale));
  }
}

async function resolveFighterSeo(data: NonNullable<Awaited<ReturnType<typeof getFighterPageData>>>, locale: "ru" | "en") {
  const { fighter, nextFight, profileRecentFights } = data;
  const [snapshot, links] = await Promise.all([getUfcRankingSnapshot(), getUfcOfficialRankingLinks()]);
  const ranking = findFighterRanking(
    snapshot?.groups ?? [],
    (officialSlug, name) => links.bySlug.get(officialSlug.toLowerCase())?.localSlug ?? links.byName.get(name.toLowerCase())?.localSlug ?? null,
    fighter.slug
  );
  const opponent = nextFight ? (nextFight.fighterAId === fighter.id ? nextFight.fighterB : nextFight.fighterA) : null;
  const lastFight = profileRecentFights[0] ?? null;

  return buildFighterSeo({
    fighter: {
      name: fighter.name,
      nameRu: fighter.nameRu,
      nickname: fighter.nickname,
      record: fighter.record,
      weightClass: fighter.weightClass,
      country: fighter.country,
      age: fighter.age,
      team: fighter.team,
      status: fighter.status
    },
    ranking,
    nextFight:
      nextFight && opponent
        ? { opponentName: getDisplayName(opponent, locale), eventName: nextFight.event.name, shortDate: boutDate(nextFight.event.date), dateLabel: locale === "ru" ? boutDate(nextFight.event.date, true) : formatDate(nextFight.event.date, locale) }
        : null,
    lastFight: lastFight
      ? {
          opponentName: cleanOpponentName(locale === "ru" ? lastFight.opponentNameRu ?? lastFight.opponentName : lastFight.opponentName),
          result: fightOutcome(lastFight.result, locale).label,
          dateLabel: formatDate(lastFight.date, locale)
        }
      : null,
    locale
  });
}

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const locale = await getLocale();
  const data = await getFighterPageData(slug);

  if (!data) {
    await redirectMergedFighter(slug, locale);
    // Real HTTP 404: metadata resolves before the streamed shell commits a 200.
    notFound();
  }

  const { fighter } = data;
  const seo = await resolveFighterSeo(data, locale);
  const description = seo.description;

  return {
    title: seo.title,
    description,
    alternates: {
      ...buildLocaleAlternates(`/fighters/${fighter.slug}`),
      canonical: localizePath(`/fighters/${fighter.slug}`, locale)
    },
    openGraph: {
      type: "profile",
      title: seo.title,
      description,
      url: localizePath(`/fighters/${fighter.slug}`, locale),
      images: [
        {
          url: ogImageUrl(fighter.photoUrl),
          alt: fighter.nameRu ?? fighter.name
        }
      ]
    },
    twitter: {
      card: "summary_large_image",
      title: seo.title,
      description,
      images: [ogImageUrl(fighter.photoUrl)]
    }
  };
}

export default async function FighterPage({
  params
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const locale = await getLocale();
  const data = await getFighterPageData(slug);

  if (!data) {
    await redirectMergedFighter(slug, locale);
    notFound();
  }

  const { fighter, nextFight, profileRecentFights, relatedArticles } = data;
  const displayName = locale === "ru" ? fighter.nameRu ?? fighter.name : fighter.name;
  const nextFightOpponent = nextFight
    ? nextFight.fighterAId === fighter.id
      ? nextFight.fighterB
      : nextFight.fighterA
    : null;
  const nextFightDateLabel = nextFight
    ? new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC"
      }).format(nextFight.event.date)
    : null;
  const siteUrl = getSiteUrl().toString().replace(/\/$/, "");
  const fighterUrl = `${siteUrl}${localizePath(`/fighters/${fighter.slug}`, locale)}`;
  const breadcrumbItems = [
    { label: locale === "ru" ? "Главная" : "Home", href: "/" },
    { label: locale === "ru" ? "Бойцы" : "Fighters", href: "/fighters" },
    { label: displayName }
  ];
  const breadcrumbJsonLd = buildTrailBreadcrumbJsonLd(breadcrumbItems, { locale, siteUrl, currentUrl: fighterUrl });
  const personJsonLd = {
    "@context": "https://schema.org",
    "@type": "Person",
    name: fighter.name,
    alternateName: [fighter.nameRu, fighter.nickname].filter(Boolean),
    description: fighter.bioEn || fighter.bio,
    image: fighter.photoUrl || undefined,
    url: fighterUrl,
    nationality: fighter.country,
    memberOf: fighter.promotion?.name
      ? {
          "@type": "SportsOrganization",
          name: fighter.promotion.name
        }
      : undefined,
    jobTitle: fighter.promotion?.shortName ? `${fighter.promotion.shortName} fighter` : "MMA fighter"
  };
  const localizedBio =
    locale === "ru"
      ? fighter.bio
      : fighter.bioEn
        ? fighter.bioEn
        : hasCyrillic(fighter.bio)
        ? buildEnglishFighterBio(fighter)
        : fighter.bio;
  const seo = await resolveFighterSeo(data, locale);
  const methods = winBreakdown(fighter, locale);
  const country = formatCountry(fighter.country, locale);

  // Страна уже есть в шапке. Одна она не требует отдельной вкладки.
  const hasVitals = Boolean(fighter.age || fighter.heightCm || fighter.reachCm || fighter.team?.trim());
  const latest = profileRecentFights[0];
  const run = currentRun(profileRecentFights);
  const movement = seo.ranking?.change;
  const hasProfileRecentFights = profileRecentFights.length > 0;
  const statRows = buildFighterStatRows(methods.length ? {
    ...fighter, winsByKnockout: null, winsBySubmission: null, winsByDecision: null
  } : fighter, locale);
  const hasOfficialStats = statRows.length > 0;

  const [peers, stories] = await Promise.all([
    getFighterPeers({ fighter, ranking: seo.ranking, profileRecentFights, nextOpponentSlug: nextFightOpponent?.slug }),
    getFighterStories(fighter, relatedArticles)
  ]);
  const lastComparison = peers.comparisons.find(item => item.slug === latest?.opponentSlug);
  const lastOutcome = latest && fightOutcome(latest.result, locale);
  const showLast = !nextFight && lastOutcome && lastOutcome.tone !== "unknown";
  const hasRanking = peers.ranked.length > 0;
  const hasComparisons = peers.comparisons.length > 0;
  const bio = localizedBio && (
    <div className="policy-card">
      <h3>{locale === "ru" ? "Профиль бойца" : "Profile summary"}</h3>
      <p className="copy">{localizedBio}</p>
    </div>
  );
  const leadBio = !latest && !nextFight;
  const bioAfterComparisons = !leadBio && hasRanking && !stories.featured.length;

  return (
    <main className="container athlete-page">
      <JsonLd data={breadcrumbJsonLd} />
      <JsonLd data={personJsonLd} />
      <Breadcrumbs items={breadcrumbItems} locale={locale} />
      <FighterPoster fighter={fighter} profileRecentFights={profileRecentFights}
        locale={locale} country={country} ranking={seo.ranking} />

      {hasProfileRecentFights || hasVitals || hasOfficialStats || hasComparisons || hasRanking ? (
        <nav className="fighter-section-nav" aria-label={locale === "ru" ? "Разделы профиля" : "Profile sections"}>
          {hasProfileRecentFights ? (
            <a href="#recent-fights">{locale === "ru" ? "Последние бои" : "Recent fights"}</a>
          ) : null}
          {hasOfficialStats ? (
            <a href="#fighter-stats">{locale === "ru" ? "Статистика UFC" : "UFC stats"}</a>
          ) : null}
          {hasVitals ? (
            <a href="#fighter-vitals">{locale === "ru" ? "Параметры" : "Vitals"}</a>
          ) : null}
          {hasComparisons && (
            <a href="#fighter-compare">{locale === "ru" ? "Сравнить" : "Compare"}</a>
          )}
          {hasRanking && <a href="#fighter-division">{locale === "ru" ? "Рейтинг" : "Rankings"}</a>}
        </nav>
      ) : null}

      {nextFight && nextFightOpponent && nextFightDateLabel ? (
        <FighterNextFight
          fighterSlug={fighter.slug}
          locale={locale}
          opponent={{ name: getDisplayName(nextFightOpponent, locale), slug: nextFightOpponent.slug, record: nextFightOpponent.record }}
          dateLabel={nextFightDateLabel}
          event={{ name: nextFight.event.name, slug: nextFight.event.slug }}
          predictionPath={nextFight.predictionSnapshot && nextFight.slug ? `/predictions/${nextFight.event.slug}/${nextFight.slug}` : null}
        />
      ) : null}

      {showLast && latest && (
        <FighterLastFight
          locale={locale}
          opponent={cleanOpponentName(locale === "ru" ? latest.opponentNameRu ?? latest.opponentName : latest.opponentName)}
          date={formatDate(latest.date, locale)}
          outcome={lastOutcome}
          method={translateFightMethod(latest.method, locale)}
          round={latest.round}
          time={latest.time}
          historyId={latest.id}
          pairSlug={lastComparison?.pairSlug}
          eventSlug={latest.eventSlug}
          predictionSlug={latest.predictionSlug}
        />
      )}

      {locale === "ru" && ((!showLast && latest) || run || movement) && (
        <section className="athlete-summary" aria-label="Последние результаты">
          {!showLast && latest && (
            <a href={`#bout-${latest.id}`}>
              <span>Последний бой · {formatDate(latest.date, locale)}</span>
              <strong>{cleanOpponentName(latest.opponentNameRu ?? latest.opponentName)} · {fightOutcome(latest.result, locale).label} ↘</strong>
            </a>
          )}
          {run && (
            <div>
              <span>Серия по доступной истории</span>
              <strong>{run.tone === "win" ? "Побед подряд" : "Поражений подряд"} · {run.count}</strong>
            </div>
          )}
          {movement && (
            <div>
              <span>Изменение в рейтинге UFC</span>
              <strong>{movement.direction === "new" ? "Вход в рейтинг" : (movement.direction === "up" ? "↑ " : "↓ ") + movement.delta}</strong>
            </div>
          )}
        </section>
      )}

      <div className="athlete-discovery">
        <div className="athlete-highlights">
          {leadBio && bio}
          <FighterStories stories={stories.featured} locale={locale} />
          <FighterComparisons peers={peers} locale={locale} />
          {bioAfterComparisons && bio}
        </div>
        <FighterDivision peers={peers} locale={locale} />
      </div>

      {methods.length > 0 && (
        <section className="athlete-wins">
          <h2>{locale === "ru" ? "Способы побед" : "Wins by method"}</h2>
          {methods.map(method => (
            <div key={method.label}>
              <span>{method.label}</span>
              <strong>{method.wins}</strong>
              <div aria-hidden="true"><div style={{ width: method.share + "%" }} /></div>
            </div>
          ))}
        </section>
      )}

      <section className="detail-grid">
        <article className="stack">
          {!leadBio && !bioAfterComparisons && bio}

          {hasProfileRecentFights ? (
            <div className="table-card" id="recent-fights" tabIndex={-1}>
              <h3>{locale === "ru" ? "Последние бои" : "Recent fights"}</h3>

              {hasProfileRecentFights ? (
                <div className="recent-fight-cards">
                  {profileRecentFights.map((fight) => (
                    <article key={fight.id} id={`bout-${fight.id}`} tabIndex={-1} className="recent-fight-card">
                      <div className="recent-fight-head">
                        <div>
                          <p className="recent-fight-opponent">
                            {(() => {
                              const label =
                                locale === "ru"
                                  ? cleanOpponentName(fight.opponentNameRu ?? fight.opponentName)
                                  : cleanOpponentName(fight.opponentName);
                              return hasFighterSlug(fight.opponentSlug) ? (
                                <Link href={localizePath(`/fighters/${fight.opponentSlug}`, locale)}>{label}</Link>
                              ) : (
                                label
                              );
                            })()}
                          </p>
                          <p className="recent-fight-meta">
                            {fight.eventName} • {formatDate(fight.date, locale)}
                          </p>
                        </div>
                        <span className="athlete-outcome" data-outcome={fightOutcome(fight.result, locale).tone}>
                          {fightOutcome(fight.result, locale).label}
                        </span>
                      </div>

                      <div className="recent-fight-grid">
                        <div>
                          <span className="eyebrow">{locale === "ru" ? "Метод" : "Method"}</span>
                          <p className="copy">
                            {translateFightMethod(fight.method, locale) || (locale === "ru" ? "Нет данных" : "No data")}
                          </p>
                        </div>
                        <div>
                          <span className="eyebrow">{locale === "ru" ? "Раунд / время" : "Round / time"}</span>
                          <p className="copy">
                            {fight.round || fight.time
                              ? `${fight.round ? `R${fight.round}` : ""}${fight.round && fight.time ? " • " : ""}${fight.time ?? ""}`
                              : locale === "ru"
                                ? "Нет данных"
                                : "No data"}
                          </p>
                        </div>
                      </div>

                      {fight.eventSlug ? (
                        <div className="recent-fight-links">
                          <Link href={localizePath(`/events/${fight.eventSlug}`, locale)}>
                            {locale === "ru" ? "Кард и результаты турнира" : "Event card and results"}
                          </Link>
                          {fight.predictionSlug ? (
                            <Link href={localizePath(`/predictions/${fight.eventSlug}/${fight.predictionSlug}`, locale)}>
                              {locale === "ru" ? "Разбор боя" : "Fight breakdown"}
                            </Link>
                          ) : null}
                        </div>
                      ) : null}

                    </article>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {!nextFight && <FighterWhereNext locale={locale} weightClass={hasRanking ? "" : fighter.weightClass} />}
        </article>

        <aside className="stack">
          {hasVitals ? (
            <div className="policy-card" id="fighter-vitals" tabIndex={-1}>
              <h3>{locale === "ru" ? "Параметры" : "Vitals"}</h3>
              {fighter.age ? (
                <p className="copy">
                  {locale === "ru" ? "Возраст" : "Age"}: {fighter.age}
                </p>
              ) : null}
              {fighter.heightCm ? (
                <p className="copy">
                  {locale === "ru" ? "Рост" : "Height"}: {formatVitalNumber(fighter.heightCm, locale === "ru" ? "см" : "cm", locale)}
                </p>
              ) : null}
              {fighter.reachCm ? (
                <p className="copy">
                  {locale === "ru" ? "Размах рук" : "Reach"}: {formatVitalNumber(fighter.reachCm, locale === "ru" ? "см" : "cm", locale)}
                </p>
              ) : null}
              {country && <p className="copy">{country}</p>}
              {fighter.team && <p className="copy">{locale === "ru" ? "Клуб" : "Team"} · {fighter.team}</p>}
            </div>
          ) : null}

          {hasOfficialStats ? (
            <div className="policy-card" id="fighter-stats" tabIndex={-1}>
              <h3>{locale === "ru" ? "Официальная статистика UFC" : "Official UFC stats"}</h3>
              <div className="recent-fight-grid">
                {statRows.map((row) => (
                  <div key={row.label}>
                    <span className="eyebrow">{row.label}</span>
                    <p className="copy">{row.value}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {stories.rest.length > 0 ? (
            <div className="policy-card">
              <h3>{locale === "ru" ? "Связанные материалы" : "Related stories"}</h3>
              <ul>
                {stories.rest.map((article) => (
                  <li key={article.id}>
                    <MetrikaInternalLink goal="fighter_story_click" href={localizePath(getArticleHref(article.category, article.slug), locale)}>
                      {article.title}
                    </MetrikaInternalLink>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      </section>
    </main>
  );
}
