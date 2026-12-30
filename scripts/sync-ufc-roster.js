#!/usr/bin/env node

const { PrismaClient } = require("@prisma/client");
const { canAdvanceRecord, normalizeRecord, isRejectedCareerRecord } = require("./fighter-record");
const { fighterNameKey, findFighterByNameKey } = require("./fighter-name-matching");
const { inferResultFromNotes } = require("./ufc-fight-notes");
const { persistImageLocally } = require("./local-image-store");

const {
  buildGenericBio,
  buildGenericBioEn,
  extractMetaContent,
  fetchJson,
  fetchText,
  normalizeCountry,
  parseArgs,
  parseMetricNumber,
  parseTextDate,
  sameRecentFight,
  saveRecentFights,
  slugify,
  stripTags,
  titleCase,
  transliterateName,
  getManualRussianName,
  getPreferredRussianName,
  localizeUfcFighterProfileWithDeepSeek
} = require("./fighter-import-utils");

const prisma = new PrismaClient();

function pick(html, regex) {
  const match = html.match(regex);
  return stripTags(match?.[1] || "");
}

function pickBioField(html, label) {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(
    new RegExp(
      `<div class="c-bio__label">${escapedLabel}<\\/div>[\\s\\S]*?<div class="c-bio__text">([\\s\\S]*?)<\\/div>`,
      "i"
    )
  );

  return stripTags(match?.[1] || "");
}

function sanitizeTeam(value) {
  const clean = stripTags(String(value || ""))
    .replace(/\s+,/g, ",")
    .replace(/,\s*,/g, ", ")
    .replace(/\s{2,}/g, " ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\bMikwaukee\b/gi, "Milwaukee")
    .replace(/\bFintess\b/gi, "Fitness")
    .trim();

  if (!clean || /^(unknown|n\/a|none|tbd|not available|ufc performance institute)$/i.test(clean)) {
    return "";
  }

  return clean;
}

function sanitizeStyle(value) {
  const clean = stripTags(String(value || ""))
    .replace(/\s{2,}/g, " ")
    .trim();

  if (!clean || /stats|profile|news|read more|view complete/i.test(clean) || clean.length > 80) {
    return "MMA";
  }

  return clean;
}

function shouldReuseExistingBioRu(value) {
  const clean = stripTags(String(value || "")).replace(/\s+/g, " ").trim();
  if (!clean) {
    return false;
  }

  return clean.length > 220 && !/\(В-П-Н\)|сохраняет заметную позицию в дивизионе|на текущий момент входит в число чемпионов своей организации|сейчас значится вне активных выступлений/i.test(clean);
}

function shouldReuseExistingBioEn(value) {
  const clean = stripTags(String(value || "")).replace(/\s+/g, " ").trim();
  if (!clean) {
    return false;
  }

  return clean.length > 220 && !/[А-Яа-яЁё]/.test(clean) && !/stats, fight results, news|currently holds championship status in the promotion|currently listed outside active competition/i.test(clean);
}

function parseInchesToCm(rawValue) {
  const match = String(rawValue || "").match(/(\d+(?:\.\d+)?)/);
  if (!match) {
    return null;
  }

  return Math.round(Number(match[1]) * 2.54);
}

function normalizePhotoUrl(rawUrl) {
  const value = String(rawUrl || "").replace(/&amp;/g, "&").trim();
  if (!value || /no-profile-image/i.test(value)) {
    return null;
  }

  return value;
}

function parseUfcRosterEntries(html) {
  const chunks = html.split('<div class="c-listing-athlete-flipcard__inner">').slice(1);
  const entries = [];

  for (const chunk of chunks) {
    const slug = (chunk.match(/href="\/athlete\/([^"?#/]+)"/i) || [])[1];
    if (!slug) {
      continue;
    }

    const name = stripTags((chunk.match(/<span class="c-listing-athlete__name">\s*([^<]+)\s*<\/span>/i) || [])[1] || "");
    const recordRaw = stripTags((chunk.match(/<span class="c-listing-athlete__record">\s*([^<]+)\s*<\/span>/i) || [])[1] || "");
    const weightClass = stripTags((chunk.match(/<span class="c-listing-athlete__title">([\s\S]*?)<\/span>/i) || [])[1] || "");
    const imageMatches = [...chunk.matchAll(/<img[^>]+src="([^"]+)"/gi)].map((match) => normalizePhotoUrl(match[1])).filter(Boolean);

    entries.push({
      slug,
      url: `https://www.ufc.com/athlete/${slug}`,
      name,
      record: nextUfcRecord("", recordRaw) ?? "",
      weightClass: stripTags(weightClass),
      rosterPhotoUrl: imageMatches[0] || null
    });
  }

  return entries;
}

async function collectUfcRosterEntries() {
  const entriesBySlug = new Map();
  let page = 0;

  while (page < 200) {
    const html = await fetchText(`https://www.ufc.com/athletes/all?page=${page}`);
    const pageEntries = parseUfcRosterEntries(html);
    if (!pageEntries.length) {
      break;
    }

    for (const entry of pageEntries) {
      if (!entriesBySlug.has(entry.slug)) {
        entriesBySlug.set(entry.slug, entry);
      }
    }

    if (!html.includes(`href="?page=${page + 1}"`)) {
      break;
    }

    page += 1;
  }

  return [...entriesBySlug.values()];
}

function parseStatusTag(html, existingStatus) {
  const tags = [...html.matchAll(/<p class="hero-profile__tag">\s*([\s\S]*?)\s*<\/p>/gi)]
    .map((match) => stripTags(match[1]).replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const tagText = tags.join(" | ");

  if (/champion|title holder|interim/i.test(tagText)) {
    return "champion";
  }

  if (/retired|hall of fame|not fighting/i.test(tagText)) {
    return "retired";
  }

  if (/prospect|contender series|road to ufc/i.test(tagText)) {
    return "prospect";
  }

  if (/active/i.test(tagText)) {
    return "active";
  }

  return existingStatus === "prospect" ? "prospect" : "active";
}

function parseCompareStat(html, label) {
  const values = [...html.matchAll(/<div class="c-stat-compare__number">\s*([^<]+?)\s*(?:<div class="c-stat-compare__percent">%\s*<\/div>)?\s*<\/div>\s*<div class="c-stat-compare__label">([^<]+)<\/div>/gi)];
  const match = values.find((item) => stripTags(item[2]).toLowerCase() === label.toLowerCase());
  return stripTags(match?.[1] || "");
}

function parseCircleStat(html, label) {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`<title>[^<]*?${escapedLabel}[^<]*?(\\d+)%<\\/title>`, "i"));
  return stripTags(match?.[1] || "");
}

function parseCareerStat(html, label) {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(
    new RegExp(`<p class="hero-profile__stat-numb">(\\d+)<\\/p>\\s*<p class="hero-profile__stat-text">${escapedLabel}<\\/p>`, "i")
  );

  return match ? Number(match[1]) : null;
}

function parseThreeBarStat(html, label) {
  const values = [...html.matchAll(/<div class="c-stat-3bar__label">([^<]+)<\/div>\s*<div class="c-stat-3bar__value">([^<]+)<\/div>/gi)];
  const match = values.find((item) => stripTags(item[1]).toLowerCase() === label.toLowerCase());
  const value = stripTags(match?.[2] || "");
  const numeric = value.match(/(\d+)/);
  return numeric ? Number(numeric[1]) : null;
}

function parseFloatValue(raw) {
  const match = String(raw || "").match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function normalizeOpponentName(value) {
  return stripTags(String(value || ""))
    .replace(/^by\s+/i, "")
    .replace(/\s+(via|at|in)\b[\s\S]*$/i, "")
    .trim();
}

function normalizeFightPersonKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-zа-я0-9]+/gi, " ")
    .trim();
}

function isSelfOpponentName(opponentName, athleteSlug, athleteName) {
  const normalizedOpponent = normalizeFightPersonKey(opponentName);
  if (!normalizedOpponent) {
    return false;
  }

  const athleteSlugKey = normalizeFightPersonKey(String(athleteSlug || "").replace(/-/g, " "));
  const athleteNameKey = normalizeFightPersonKey(athleteName);
  const athleteLastNameKey = athleteNameKey.split(" ").filter(Boolean).slice(-1)[0] || "";

  return (
    normalizedOpponent === athleteSlugKey ||
    normalizedOpponent === athleteNameKey ||
    (athleteLastNameKey && normalizedOpponent === athleteLastNameKey)
  );
}

function isPlaceholderRecentFightValue(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) {
    return true;
  }

  return [
    "opponent not listed",
    "result pending",
    "соперник не указан",
    "результат уточняется"
  ].includes(normalized);
}

function isValidRecentFight(fight) {
  if (!fight || !(fight.date instanceof Date) || !(fight.date <= new Date())) {
    return false;
  }

  if (isPlaceholderRecentFightValue(fight.opponentName) || isPlaceholderRecentFightValue(fight.result) ||
      /\b(?:TBA|TBD|unknown)\b/i.test(fight.opponentName)) {
    return false;
  }

  if (!String(fight.eventName || "").trim()) {
    return false;
  }

  return true;
}

// На карточке только одна плашка Win. Сторону и её исход определяем
// исключительно по классу блока фотографии и ссылке внутри этого блока.
function parseCardCorners(html) {
  const links = [...html.matchAll(/<a\b[^>]*\bhref=["'](?:https?:\/\/[^/"']+)?\/athlete\/([^"'?#/]+)[^"']*["'][^>]*>([^<]+)<\/a>/gi)];
  const labels = new Map(links.map(([, slug, name]) => [slug, stripTags(name)]));
  const images = html.split(/(?=<div\b[^>]*\bclass=["'][^"']*\bc-card-event--athlete-results__image\b)/i).slice(1);
  if (images.length !== 2) return [];
  const corners = images.map((image) => {
    const block = image.split(/c-card-event--athlete-results__(?:headline|info)\b/i)[0];
    const slug = block.match(/\bhref=["'](?:https?:\/\/[^/"']+)?\/athlete\/([^"'?#/]+)/i)?.[1];
    const label = labels.get(slug);
    if (!slug || !label) return null;
    const classes = block.match(/^<div\b[^>]*\bclass=["']([^"']*)["']/i)?.[1] || "";
    const results = classes.toLowerCase().split(/\s+/).filter((value) => /^(?:win|loss|draw|nc)$/.test(value));
    if (results.length > 1) return null;
    // У некоторых фото alt содержит подпись Getty Images, а не имя.
    const alt = stripTags(block.match(/<img\b[^>]*\balt="([^"]+)"/i)?.[1] || "");
    const name = /^[\p{L}\p{M} .’'-]{2,65}$/u.test(alt) && normalizeFightPersonKey(alt).includes(normalizeFightPersonKey(label)) ? alt : label;
    return { slug, name, outcome: results[0] };
  });
  if (!corners[0] || !corners[1] || corners[0].slug === corners[1].slug) return [];
  const [a, b] = corners.map((corner) => corner.outcome);
  if (a && b && { win: "loss", loss: "win", draw: "draw", nc: "nc" }[a] !== b) return [];
  return corners;
}

function mergeParsedRecentFight(base, incoming) {
  return {
    opponentName: incoming.opponentName.length > base.opponentName.length ? incoming.opponentName : base.opponentName,
    eventName: incoming.eventName.length > base.eventName.length ? incoming.eventName : base.eventName,
    result: base.result,
    method: String(incoming.method || "").trim() || base.method || null,
    date: base.date,
    round: incoming.round || base.round || null,
    time: incoming.time || base.time || null,
    weightClass: incoming.weightClass || base.weightClass || null,
    notes: String(incoming.notes || "").trim() ? incoming.notes : base.notes
  };
}

function parsePercentValue(raw) {
  const match = String(raw || "").match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

function parseUfcStatBlock(html) {
  return {
    winsByKnockout: parseCareerStat(html, "Wins by Knockout") ?? parseThreeBarStat(html, "KO/TKO"),
    winsBySubmission: parseCareerStat(html, "Wins by Submission") ?? parseThreeBarStat(html, "SUB"),
    winsByDecision: parseCareerStat(html, "Wins by Decision") ?? parseThreeBarStat(html, "DEC"),
    sigStrikesLandedPerMin: parseFloatValue(parseCompareStat(html, "Sig. Str. Landed")),
    strikeAccuracy: parsePercentValue(parseCircleStat(html, "Striking accuracy")),
    sigStrikesAbsorbedPerMin: parseFloatValue(parseCompareStat(html, "Sig. Str. Absorbed")),
    strikeDefense: parsePercentValue(parseCompareStat(html, "Sig. Str. Defense")),
    takedownAveragePer15: parseFloatValue(parseCompareStat(html, "Takedown avg")),
    takedownAccuracy: parsePercentValue(parseCircleStat(html, "Takedown Accuracy")),
    takedownDefense: parsePercentValue(parseCompareStat(html, "Takedown Defense")),
    submissionAveragePer15: parseFloatValue(parseCompareStat(html, "Submission avg")),
    averageFightTime: parseCompareStat(html, "Average fight time") || null
  };
}

function nextUfcRecord(current, incoming) {
  return canAdvanceRecord(current, incoming) ? normalizeRecord(incoming) : null;
}

// Между выборкой профиля и записью проходят запросы за фото и текстом.
// Новое значение записываем только если прежний рекорд всё ещё в базе.
function planUfcRecordUpdate(fighter, incoming) {
  const record = nextUfcRecord(fighter.record, incoming);
  if (!record || isRejectedCareerRecord(fighter, record)) {
    return { where: { id: fighter.id }, data: {} };
  }
  return { where: { id: fighter.id, record: fighter.record }, data: { record } };
}

function parseUfcProfile(html, slug, existing) {
  const name = pick(html, /hero-profile__name">([\s\S]*?)<\/h1>/i) || titleCase(slug.replace(/-/g, " "));
  const nickname = pick(html, /hero-profile__nickname">([\s\S]*?)<\/p>/i).replace(/^"+|"+$/g, "") || null;
  const division = pick(html, /hero-profile__division-title">([\s\S]*?)<\/p>/i).replace(/\s+Division$/i, "");
  const recordLine = pick(html, /hero-profile__division-body">([\s\S]*?)<\/p>/i);
  const rejected = isRejectedCareerRecord(existing, recordLine);
  const normalizedRecord = rejected ? existing.record : nextUfcRecord(existing?.record, recordLine) ?? existing?.record ?? "";
  const age = Number.parseInt(pick(html, /field--name-age[\s\S]*?field__item">([\s\S]*?)<\/div>/i), 10) || existing?.age || 0;
  const heightCm = parseInchesToCm(pickBioField(html, "Height")) || existing?.heightCm || 0;
  const reachCm = parseInchesToCm(pickBioField(html, "Reach")) || existing?.reachCm || 0;
  const placeOfBirth = pickBioField(html, "Place of Birth");
  const country = placeOfBirth.split(",").pop()?.trim() || existing?.country || "";
  const team = sanitizeTeam(pickBioField(html, "Trains at")) || sanitizeTeam(existing?.team) || "";
  const style = sanitizeStyle(pickBioField(html, "Fighting style")) || sanitizeStyle(existing?.style) || "MMA";
  const description = extractMetaContent(html, "description");
  const photoUrl = normalizePhotoUrl(extractMetaContent(html, "og:image")) || normalizePhotoUrl(pick(html, /hero-profile__image"[^>]+src="([^"]+)"/i)) || existing?.photoUrl || null;
  const koWins = pick(html, /hero-profile__stat-numb">(\d+)<\/p>\s*<p class="hero-profile__stat-text">Wins by Knockout/i);
  const subWins = pick(html, /hero-profile__stat-numb">(\d+)<\/p>\s*<p class="hero-profile__stat-text">Wins by Submission/i);
  const qnaFacts = pick(html, /field--name-qna-facts[\s\S]*?field__item">([\s\S]*?)<\/div>/i);
  const ufcStats = parseUfcStatBlock(html);
  if (rejected) {
    // Эти поля берут и вспомогательные импорты UFC. Prisma пропускает undefined.
    delete ufcStats.winsByKnockout;
    delete ufcStats.winsBySubmission;
    delete ufcStats.winsByDecision;
  }

  let highlights = `${name ? transliterateName(name) : "Боец"} сохраняет заметную позицию в дивизионе UFC.`;
  if (!rejected && (koWins || subWins)) {
    const statParts = [];
    if (koWins) statParts.push(`${koWins} побед нокаутом`);
    if (subWins) statParts.push(`${subWins} побед сабмишеном`);
    highlights = `В официальной статистике UFC у бойца отмечены ${statParts.join(" и ")}.`;
  } else if (qnaFacts) {
    const firstFact = qnaFacts
      .split(/\s{2,}|&nbsp;/)
      .map((item) => stripTags(item))
      .find(Boolean);
    if (firstFact) {
      highlights = `Официальный профиль UFC отдельно отмечает: ${firstFact}.`;
    }
  }

  return {
    slug,
    name,
    nameRu: getPreferredRussianName(name, existing?.nameRu),
    nickname,
    photoUrl,
    country: normalizeCountry(country),
    weightClass: division || existing?.weightClass || "Lightweight",
    status: parseStatusTag(html, existing?.status),
    record: normalizedRecord,
    age,
    heightCm,
    reachCm,
    ...ufcStats,
    team,
    style,
    bio:
      shouldReuseExistingBioRu(existing?.bio)
        ? existing.bio
        : buildGenericBio({
            nameRu: getPreferredRussianName(name, existing?.nameRu),
            promotionSlug: "ufc",
            country: normalizeCountry(country),
            weightClass: division,
            status: parseStatusTag(html, existing?.status),
            nickname,
            record: normalizedRecord,
            team,
            highlights,
            description
          }),
    bioEn:
      shouldReuseExistingBioEn(existing?.bioEn)
        ? existing.bioEn
        : buildGenericBioEn({
            name,
            promotionSlug: "ufc",
            country,
            weightClass: division,
            status: parseStatusTag(html, existing?.status),
            nickname,
            record: normalizedRecord,
            team,
            highlights: null,
            description
          })
  };
}

async function enrichProfileWithDeepSeek(profile) {
  const localized = await localizeUfcFighterProfileWithDeepSeek({
    name: profile.name,
    nickname: profile.nickname,
    country: profile.country,
    weightClass: profile.weightClass,
    status: profile.status,
    record: profile.record,
    team: profile.team,
    style: profile.style,
    highlights: profile.bio,
    description: profile.bioEn
  });

  return {
    ...profile,
    nameRu: getManualRussianName(profile.name) || localized.nameRu,
    bio: localized.bioRu
  };
}

function parseUfcRecentFights(html, athleteSlug, athleteName, weightClass) {
  const prettifyEventName = (value) =>
    titleCase(value.replace(/^ufcr?-(\d+)-0$/i, "ufc-$1").replace(/-/g, " "))
      .replace(/\bUfc\b/g, "UFC")
      .replace(/\bEspn\b/g, "ESPN")
      .trim();

  const parsedCardFights = [];
  const sectionStart = html.indexOf('id="athlete-record"');
  if (sectionStart >= 0) {
    const sectionHtml = html.slice(sectionStart, sectionStart + 60000);
    const cards = [...sectionHtml.matchAll(/<article class="c-card-event--athlete-results">([\s\S]*?)<\/article>/gi)];

    for (const card of cards) {
      const cardHtml = card[1];
      const resultRows = [...cardHtml.matchAll(/c-card-event--athlete-results__result-label">([^<]+)<\/div>\s*<div class="c-card-event--athlete-results__result-text">([^<]+)<\/div>/gi)];
      const dateText = pick(cardHtml, /c-card-event--athlete-results__date">([^<]+)<\/div>/i);
      const eventUrl = (cardHtml.match(/href="(https:\/\/www\.ufc\.com\/event\/[^"#?]+)(?:#[^"]*)?"/i) || [])[1] || "";
      const eventSlug = eventUrl.split("/event/")[1] || "";
      const eventName = prettifyEventName(eventSlug) || "UFC";
      const corners = parseCardCorners(cardHtml);
      const ourIndex = corners.findIndex((corner) => corner.slug === athleteSlug);
      if (ourIndex === -1 || !dateText) continue;
      const opponentName = normalizeOpponentName(corners[1 - ourIndex].name);
      const mappedResult = {
        win: "Победа", loss: "Поражение", draw: "Ничья", nc: "Несостоявшийся бой"
      }[corners[ourIndex].outcome];
      if (!mappedResult) continue;

      const resultMap = new Map(resultRows.map((match) => [stripTags(match[1]).toLowerCase(), stripTags(match[2])]));
      const parsedFight = {
        opponentName,
        eventName,
        result: mappedResult,
        method: resultMap.get("method") || (resultMap.get("methode") === "Übermittlung" ? "Submission" : resultMap.get("methode")) || null,
        date: parseTextDate(dateText),
        round: Number(resultMap.get("round") || resultMap.get("runden")) || null,
        time: resultMap.get("time") || resultMap.get("zeit") || null,
        weightClass,
        notes: null
      };

      if (isValidRecentFight(parsedFight) && !isSelfOpponentName(parsedFight.opponentName, athleteSlug, athleteName)) {
        parsedCardFights.push(parsedFight);
      }
    }
  }

  const qnaMatch = html.match(/field--name-qna-ufc[\s\S]*?field__item">([\s\S]*?)<\/div>/i);
  const qnaRaw = qnaMatch?.[1] || "";
  const fights = [...parsedCardFights];
  // У Нунес и Залала в одном <p> до девяти боёв через <br><br>.
  // Каждая запись должна иметь собственную пару «турнир + дата».
  const blocks = [...qnaRaw.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .flatMap(([, paragraph]) => paragraph.split(/(?=<strong\b)/i));

  for (const block of blocks) {
    const header = block.match(/^<strong\b[^>]*>([\s\S]*?)<\/strong>/i);
    if (!header) continue;
    const eventName = stripTags(header[1]);
    const description = stripTags(block.slice(header[0].length)).match(/^\((\d{1,2}\/\d{1,2}\/\d{2})\)\s*(.+)$/);
    if (!eventName || !description) continue;
    const [, dateText, body] = description;
    const parsedDate = parseTextDate(
      dateText.replace(/(\d{1,2})\/(\d{1,2})\/(\d{2})/, (_, m, d, y) => {
        const year = Number(y) > 50 ? `19${y}` : `20${y}`;
        const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        return `${monthNames[Number(m) - 1]} ${d} ${year}`;
      })
    );

    const result = inferResultFromNotes(body, athleteName);
    if (!result) continue;

    const opponentPattern =
      /\b(?:over|against|submitted|stopped|knocked out|defeated|drew with|by|to)\s+([\p{Lu}][\p{L}.'’\-]*(?:\s+(?:[\p{Lu}][\p{L}.'’\-]*|da|de|dos|van|von)){0,4})(?=\s+(?:via|at|in|to|by)\b|[.,]|$)/u;
    const opponentMatch = body.split(/,?\s+(?:later\s+)?(?:was\s+)?overturned\b/i)[0].match(opponentPattern);
    const opponentName = normalizeOpponentName(opponentMatch?.[1] || "Соперник не указан");

    const roundMatch = body.match(/(?:round|R)(?:\s|\.?)(\d+)/i);
    const timeMatch = body.match(/at\s+(\d:\d{2})/i);
    const methodMatch =
      body.match(/via ([^.]+?)(?: at|\.|$)/i) ||
      body.match(/won a ([^.]+?decision)(?: over| to|\.|$)/i) ||
      body.match(/lost a ([^.]+?decision)(?: to| over|\.|$)/i) ||
      body.match(/scored a ([^.]+?decision)(?: over| to|\.|$)/i) ||
      body.match(/stopped [^.]+ via ([^.]+?)(?: at|\.|$)/i) ||
      body.match(/was disqualified/i);
    const decisionRoundMatch = body.match(/(three|five)\s+round/i);
    const ordinal = body.match(/\b(first|second|third|fourth|fifth) round\b/i)?.[1]?.toLowerCase();
    let derivedRound = roundMatch ? Number(roundMatch[1]) : ["first", "second", "third", "fourth", "fifth"].indexOf(ordinal) + 1 || null;
    let derivedTime = timeMatch?.[1] || null;

    if (!derivedRound && /decision/i.test(methodMatch?.[1] || methodMatch?.[0] || "")) {
      derivedRound = decisionRoundMatch?.[1]?.toLowerCase() === "five" ? 5 : 3;
    }
    if (!derivedTime && /decision/i.test(methodMatch?.[1] || methodMatch?.[0] || "")) {
      derivedTime = "5:00";
    }

    const parsedFight = {
      opponentName,
      eventName,
      result,
      method:
        stripTags(methodMatch?.[1] || methodMatch?.[0] || "")
          .replace(/^won a\s+/i, "")
          .replace(/^scored a\s+/i, "")
          .replace(/^via\s+/i, "")
          .replace(/was disqualified/gi, "disqualification") || null,
      date: parsedDate,
      round: derivedRound,
      time: derivedTime,
      weightClass,
      notes: body
    };

    if (isValidRecentFight(parsedFight) && !isSelfOpponentName(parsedFight.opponentName, athleteSlug, athleteName)) {
      fights.push(parsedFight);
    }
  }

  const deduped = [];
  for (const fight of fights) {
    const index = deduped.findIndex((entry) => sameRecentFight(entry, fight));
    if (index < 0) {
      deduped.push(fight);
    } else if (deduped[index].result === fight.result) {
      deduped[index] = mergeParsedRecentFight(deduped[index], fight);
    } else if (fight.result === "Несостоявшийся бой") {
      // Пересмотр в Q&A может появиться раньше обновления карточки.
      deduped[index] = fight;
    }
  }
  return deduped.sort((a, b) => b.date - a.date);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const limit = args.limit ? Number.parseInt(args.limit, 10) : null;
  const offset = args.offset ? Number.parseInt(args.offset, 10) : 0;
  const singleSlug = typeof args.slug === "string" ? String(args.slug).trim().replace(/^\/+|\/+$/g, "") : "";
  const useDeepSeek = args.deepseek === "false" ? false : true;

  const promotion = await prisma.promotion.findUnique({
    where: { slug: "ufc" }
  });

  if (!promotion) {
    throw new Error("Promotion ufc not found");
  }

  const entries = singleSlug ? [{ slug: singleSlug, url: `https://www.ufc.com/athlete/${singleSlug}`, rosterPhotoUrl: null }] : await collectUfcRosterEntries();
  const scopedEntries = singleSlug ? entries : entries.slice(offset, limit ? offset + limit : undefined);
  let created = 0;
  let updated = 0;

  console.log(`Found ${entries.length} UFC roster entries. Processing ${scopedEntries.length}.`);

  for (const entry of scopedEntries) {
    try {
      const { fighter, created: wasCreated } = await syncUfcRosterEntry(prisma, promotion, entry, { useDeepSeek });

      if (wasCreated) {
        created += 1;
        console.log(`Created UFC fighter: ${fighter.name}`);
      } else {
        updated += 1;
        console.log(`Updated UFC fighter: ${fighter.name}`);
      }
    } catch (error) {
      console.error(`Failed UFC sync for ${entry.url || entry.slug}: ${error.message || error}`);
    }
  }

  console.log(`UFC sync complete. Created: ${created}. Updated: ${updated}.`);
}

async function findRosterFighterByName(prismaClient, name) {
  const longest = fighterNameKey(name)
    .split(" ")
    .sort((a, b) => b.length - a.length)[0];
  if (!longest || longest.length < 3) return null;

  const candidates = await prismaClient.fighter.findMany({
    where: { name: { contains: longest, mode: "insensitive" } },
    include: { recentFights: true }
  });
  return findFighterByNameKey(name, candidates);
}

async function syncUfcRosterEntry(prismaClient, promotion, entry, options = {}) {
  const { slug, url } = entry;
  const useDeepSeek = options.useDeepSeek !== false;
  let existing = await prismaClient.fighter.findUnique({
    where: { slug },
    include: { recentFights: true }
  });

  const html = await fetchText(url);
  let profile = parseUfcProfile(html, slug, existing);

  // UFC.com отдаёт серверу ufc.ru с транслитерированными слагами
  // («dzhek-della-maddalena»): по слагу живой профиль не находится, и синк
  // заводил второй. Ищем по имени и обновляем найденный профиль, не трогая слаг.
  if (!existing) {
    const byName = await findRosterFighterByName(prismaClient, profile.name);
    if (byName) {
      existing = byName;
      profile = parseUfcProfile(html, slug, existing);
    }
  }

  if (useDeepSeek) {
    try {
      profile = await enrichProfileWithDeepSeek(profile);
    } catch (error) {
      console.error(`DeepSeek fighter localization failed for ${slug}: ${error.message || error}`);
    }
  }

  const localizedPhotoUrl = await persistImageLocally({
    bucket: "fighters",
    key: slug,
    sourceUrl: profile.photoUrl || entry.rosterPhotoUrl || existing?.photoUrl || null
  }).catch(() => profile.photoUrl || entry.rosterPhotoUrl || existing?.photoUrl || null);

  const data = {
    slug: existing ? existing.slug : profile.slug,
    name: profile.name,
    nameRu: profile.nameRu,
    nickname: profile.nickname,
    photoUrl: localizedPhotoUrl,
    country: profile.country,
    weightClass: titleCase(profile.weightClass),
    status: profile.status,
    age: profile.age,
    heightCm: profile.heightCm,
    reachCm: profile.reachCm,
    winsByKnockout: profile.winsByKnockout,
    winsBySubmission: profile.winsBySubmission,
    winsByDecision: profile.winsByDecision,
    sigStrikesLandedPerMin: profile.sigStrikesLandedPerMin,
    strikeAccuracy: profile.strikeAccuracy,
    sigStrikesAbsorbedPerMin: profile.sigStrikesAbsorbedPerMin,
    strikeDefense: profile.strikeDefense,
    takedownAveragePer15: profile.takedownAveragePer15,
    takedownAccuracy: profile.takedownAccuracy,
    takedownDefense: profile.takedownDefense,
    submissionAveragePer15: profile.submissionAveragePer15,
    averageFightTime: profile.averageFightTime,
    team: profile.team,
    style: profile.style,
    bio: profile.bio,
    bioEn: profile.bioEn,
    promotionId: promotion.id
  };

  const change = existing && planUfcRecordUpdate(existing, profile.record);
  const fighter = change
    ? await prismaClient.fighter.update({
        where: change.where,
        data: { ...data, ...change.data }
      })
    : await prismaClient.fighter.create({
        data: { ...data, record: profile.record }
      });

  const recentFights = parseUfcRecentFights(html, slug, data.name, data.weightClass);
  await saveRecentFights(prismaClient, fighter.id, recentFights);

  return {
    fighter,
    created: !existing
  };
}

async function syncUfcFighterBySlug(prismaClient, slug, options = {}) {
  const normalizedSlug = String(slug || "").trim().replace(/^\/+|\/+$/g, "");
  if (!normalizedSlug) {
    throw new Error("UFC slug is required");
  }

  const promotion = await prismaClient.promotion.findUnique({
    where: { slug: "ufc" }
  });

  if (!promotion) {
    throw new Error("Promotion ufc not found");
  }

  return syncUfcRosterEntry(prismaClient, promotion, {
    slug: normalizedSlug,
    url: `https://www.ufc.com/athlete/${normalizedSlug}`,
    rosterPhotoUrl: null
  }, options);
}

module.exports = {
  collectUfcRosterEntries,
  normalizePhotoUrl,
  parseStatusTag,
  parseUfcProfile,
  parseUfcRecentFights,
  parseUfcStatBlock,
  planUfcRecordUpdate,
  syncUfcFighterBySlug,
  syncUfcRosterEntry,
  main
};

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error.message || error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
