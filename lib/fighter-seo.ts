// SEO-строки карточки бойца под запрос-имя. По Search Console (июнь–сентябрь
// 2026) карточки собирали 180 тыс. показов по запросам вида «сонг ядонг» при
// CTR 0.16%: заголовок и описание должны сразу отвечать, кто это, какой рекорд,
// какая позиция и когда следующий бой.

import { findRankingDivision } from "@/lib/ranking-divisions";
import { formatWeightClass } from "@/lib/display";
import type { Locale } from "@/lib/locale-config";
import { shortEventName } from "@/lib/bout-seo";
import { isPoundForPoundRankingGroup, parseRankChange, type RankChange } from "@/lib/ufc-rankings";

export type FighterRanking = { division: string; rank: number; champion: boolean; change?: RankChange };

type RankingGroupLike = {
  title: string;
  champion: { name: string; officialSlug: string };
  rows: ReadonlyArray<{ rank: number; badge?: string | null; name: string; officialSlug: string }>;
};

// Позиция бойца в дивизионном рейтинге по снимку UFC. P4P пропускаем: это не
// дивизион. resolveSlug переводит официальный слаг или имя в наш слаг.
export function findFighterRanking(
  groups: ReadonlyArray<RankingGroupLike>,
  resolveSlug: (officialSlug: string, name: string) => string | null | undefined,
  localSlug: string
): FighterRanking | null {
  for (const group of groups) {
    if (isPoundForPoundRankingGroup(group.title)) {
      continue;
    }
    if (group.champion.name && resolveSlug(group.champion.officialSlug, group.champion.name) === localSlug) {
      return { division: group.title, rank: 0, champion: true };
    }
    for (const row of group.rows) {
      if (resolveSlug(row.officialSlug, row.name) === localSlug) {
        const change = parseRankChange(row.badge);
        return { division: group.title, rank: row.rank, champion: false, ...(change ? { change } : {}) };
      }
    }
  }
  return null;
}

// Русские падежи названия дивизиона: «Легчайший вес» → «легчайшего веса» /
// «легчайшем весе». Прилагательные на -ий после н/ш склоняются мягко.
function divisionCase(title: string, form: "genitive" | "prepositional") {
  const words = title.trim().toLowerCase().split(/\s+/);
  return words
    .map((word) => {
      if (word === "вес") return form === "genitive" ? "веса" : "весе";
      if (word === "женский") return form === "genitive" ? "женского" : "женском";
      if (word.endsWith("ий")) {
        const soft = /[нш]ий$/.test(word);
        const stem = word.slice(0, -2);
        return form === "genitive" ? `${stem}${soft ? "его" : "ого"}` : `${stem}${soft ? "ем" : "ом"}`;
      }
      if (word.endsWith("ый")) {
        const stem = word.slice(0, -2);
        return form === "genitive" ? `${stem}ого` : `${stem}ом`;
      }
      return word;
    })
    .join(" ");
}

function ageLabel(age: number, locale: Locale) {
  if (locale !== "ru") return `${age} years`;
  const mod10 = age % 10;
  const mod100 = age % 100;
  const word = mod100 >= 11 && mod100 <= 14 ? "лет" : mod10 === 1 ? "год" : mod10 >= 2 && mod10 <= 4 ? "года" : "лет";
  return `${age} ${word}`;
}

function rankLabel(ranking: FighterRanking, locale: Locale) {
  if (ranking.champion) return locale === "ru" ? "Чемпион UFC" : "UFC champion";
  return locale === "ru"
    ? `№${ranking.rank} ${divisionCase(ranking.division, "genitive")}`
    : `#${ranking.rank} ${formatWeightClass(ranking.division, "en").toLowerCase()}`;
}

export type FighterSeoInput = {
  fighter: {
    name: string;
    nameRu: string | null;
    nickname: string | null;
    record: string | null;
    weightClass: string;
    country: string | null;
    age: number | null;
    team: string | null;
    status: string;
  };
  ranking: FighterRanking | null;
  nextFight: { opponentName: string; eventName: string; shortDate?: string; dateLabel: string } | null;
  lastFight: { opponentName: string; result: string; dateLabel: string } | null;
  locale: Locale;
};

export function buildFighterSeo({ fighter, ranking, nextFight, lastFight, locale }: FighterSeoInput) {
  const ru = locale === "ru";
  const division = ranking && findRankingDivision(ranking.division);
  if (ranking && division) ranking = { ...ranking, division: ru ? division.ruTitle : division.enTitle };
  const displayName = (ru ? fighter.nameRu : null) ?? fighter.name;
  const fullName = ru && fighter.nameRu ? `${fighter.nameRu} (${fighter.name})` : fighter.name;
  const record = fighter.record?.trim() || null;
  const weightClass = formatWeightClass(fighter.weightClass, locale);
  const nickname = fighter.nickname?.trim() || null;
  const country = fighter.country?.trim() || null;

  const brief = record?.replace(/^(\d+-\d+)-0$/, "$1");
  const upcoming = nextFight && `${displayName} — следующий бой ${nextFight.shortDate ?? nextFight.dateLabel} · ${nextFight.opponentName}`;
  const facts = [brief && "рекорд " + brief, lastFight && "последний бой"].filter(Boolean);
  const title = ru
    ? upcoming
      ? upcoming + (brief && upcoming.length + brief.length <= 61 ? ", рекорд " + brief : "")
      : displayName + " — " + (facts.length ? facts.join(", ") + " и " : "") + "статистика UFC"
    : record
      ? `${fullName}: UFC record ${record}, stats and fights`
      : `${fullName}: UFC record, stats and fights`;

  const heroBits = [
    ranking ? rankLabel(ranking, locale) : null,
    record,
    weightClass,
    country,
    fighter.age ? ageLabel(fighter.age, locale) : null,
    fighter.team?.trim() || null
  ].filter((bit): bit is string => Boolean(bit));

  const lead: string[] = [];
  if (ru) {
    const who = `${displayName}${nickname ? ` «${nickname}»` : ""}`;
    const role = ranking?.champion
      ? `чемпион UFC в ${divisionCase(ranking.division, "prepositional")}`
      : ranking
        ? `боец UFC${country ? ` (${country})` : ""}, №${ranking.rank} ${divisionCase(ranking.division, "genitive")}`
        : // У записи без весовой категории не оставляем висящую запятую («боец UFC, .»).
          `боец UFC${country ? ` (${country})` : ""}${weightClass ? `, ${weightClass.toLowerCase()}` : ""}`;
    const tail = [record ? `рекорд ${record}` : null, fighter.age ? ageLabel(fighter.age, "ru") : null].filter(Boolean).join(", ");
    if (nextFight) {
      lead.push(`Следующий бой: ${nextFight.opponentName}, ${shortEventName(nextFight.eventName)}, ${nextFight.dateLabel}.`);
    } else if (lastFight) {
      // Имя соперника не склоняем: «поражение, Шон О'Мэлли» вместо «от Шон О'Мэлли».
      lead.push(`Последний бой: ${lastFight.opponentName}, ${lastFight.result.toLowerCase()}, ${lastFight.dateLabel}.`);
    }
    lead.push(`${who} — ${role}${tail ? `, ${tail}` : ""}.`);
    if (!nextFight && !lastFight) lead.push("Профиль и статистика UFC на FightBase.");
  } else {
    const who = `${fighter.name}${nickname ? ` "${nickname}"` : ""}`;
    const division = weightClass ? `${weightClass.toLowerCase()} ` : "";
    const role = ranking?.champion
      ? `UFC ${division}champion`
      : ranking
        ? `UFC ${division}fighter ranked #${ranking.rank}`
        : `UFC ${division}fighter`;
    const tail = [country ? `from ${country}` : null, record ? `record ${record}` : null, fighter.age ? ageLabel(fighter.age, "en") : null].filter(Boolean).join(", ");
    lead.push(`${who} — ${role}${tail ? `, ${tail}` : ""}.`);
    if (nextFight) {
      lead.push(`Next fight: ${nextFight.opponentName}, ${nextFight.eventName}, ${nextFight.dateLabel}.`);
    } else if (lastFight) {
      lead.push(`Last fight: ${lastFight.result.toLowerCase()} vs ${lastFight.opponentName}, ${lastFight.dateLabel}.`);
    }
    lead.push("UFC stats, recent fights, measurements and FightBase picks.");
  }

  return { title, description: lead.join(" "), heroBits, ranking };
}
