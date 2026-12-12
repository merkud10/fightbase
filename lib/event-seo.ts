// SEO-имя страницы турнира. По Search Console (сентябрь 2026) турниры ищут
// по-русски: «юфс 335» (2,5 тыс. показов, позиция 9), «юфс 335 кард», «когда
// юфс 335», «нурмагомедов сонг кард». Английское «UFC 335: X vs. Y» в заголовке
// этим запросам не отвечает — добавляем «ЮФС N» и русские фамилии главного боя.

import { isPlaceholderFightSlug } from "@/lib/sitemap-entries";

type MainEventSide = { slug: string; name: string };
export type MainEvent = { a: MainEventSide; b: MainEventSide } | null;

export function surname(name: string) {
  const words = name.trim().split(/\s+/);
  return words[words.length - 1] ?? "";
}

// Пока соперник не объявлен, в главном бою стоит «Opponent TBA — TBA»:
// в заголовок и описание такое не выводим.
export function isRealMainEvent(main: MainEvent): main is NonNullable<MainEvent> {
  if (!main) return false;
  return [main.a, main.b].every(
    (side) => !isPlaceholderFightSlug(side.slug) && !/^(opponent\s+)?(tba|tbd)$/i.test(side.name.trim())
  );
}

export function buildEventSeoName(eventName: string, main: MainEvent) {
  const pair = isRealMainEvent(main) ? `${surname(main.a.name)} — ${surname(main.b.name)}` : null;

  const numbered = eventName.match(/^UFC\s+(\d+)\b/i);
  if (numbered) {
    const base = `UFC ${numbered[1]} (ЮФС ${numbered[1]})`;
    return pair ? `${base} ${pair}` : base;
  }

  // «UFC Fight Night: Moicano vs. Nolan» → «UFC Fight Night: Мойкано — Нолан».
  const named = eventName.match(/^(.+?):\s*\S.*\bvs\.?\s+\S/i);
  if (named && pair) {
    return `${named[1]}: ${pair}`;
  }

  return eventName;
}

// Заголовок предстоящего турнира. Google режет title примерно на 60 символах,
// и у «UFC 335 (ЮФС 335) Оливейра — Лопес: кард участников…» в выдаче (31.10.2026)
// осталось только имя турнира, а запросы — «юфс 335 кард», «ufc 335 кард».
// Поэтому у номерных турниров «кард» сразу после номера.
export function buildUpcomingEventTitle(eventName: string, main: MainEvent) {
  const numbered = eventName.match(/^UFC\s+(\d+)\b/i);
  if (numbered) {
    const base = `UFC ${numbered[1]} (ЮФС ${numbered[1]})`;
    return isRealMainEvent(main)
      ? `${base} кард: ${surname(main.a.name)} — ${surname(main.b.name)}, дата и время по Москве`
      : `${base}: кард участников, дата и время по Москве`;
  }
  return `${buildEventSeoName(eventName, main)}: кард участников, дата и время по Москве`;
}

// H1 предстоящего турнира. Google берёт заголовок сниппета из H1, когда тот
// расходится с <title>: 16.11.2026 в выдаче по «юфс 335 кард» стояло «UFC 335
// (ЮФС 335) Оливейра — Лопес» — дословно H1, без слова «кард» из title. Поэтому
// у номерного турнира H1 повторяет начало title.
export function buildUpcomingEventHeading(eventName: string, main: MainEvent) {
  const numbered = eventName.match(/^UFC\s+(\d+)\b/i);
  if (numbered && isRealMainEvent(main)) {
    return `UFC ${numbered[1]} (ЮФС ${numbered[1]}) кард: ${surname(main.a.name)} — ${surname(main.b.name)}`;
  }
  return buildEventSeoName(eventName, main);
}

// Пары после главного боя для описания: конкуренты в сниппете перечисляют
// громкие бои карда («Павлович — Перейра, Морено — Джонсон»), а у нас было
// только «Кард из 6 боёв».
export function buildCardHighlights(fights: MainEvent[], limit = 3) {
  return fights
    .filter(isRealMainEvent)
    .slice(0, limit)
    .map((fight) => `${surname(fight.a.name)} — ${surname(fight.b.name)}`);
}

type HubFighter = { slug: string; name: string; nameRu: string | null };
type HubEvent = {
  name: string;
  date: Date;
  fights: readonly { isMainEvent: boolean; fighterA: HubFighter; fighterB: HubFighter }[];
};

// Дата турнира хранится как календарная дата UTC, как и в таблице расписания.
export function nextCardLabel(event?: HubEvent, now = new Date()) {
  // При задержке синхронизации вчерашний кард может ещё идти, но более
  // старые события нельзя рекламировать в поиске как ближайшие.
  if (!event || event.date.getTime() < now.getTime() - 48 * 60 * 60 * 1000) return null;
  const date = event.date.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });
  const number = event.name.match(/^UFC\s+\d+\b/i)?.[0];
  const fight = event.fights.find((item) => item.isMainEvent);
  const side = (fighter: HubFighter) => ({ slug: fighter.slug, name: fighter.nameRu || fighter.name });
  const main = fight ? { a: side(fight.fighterA), b: side(fight.fighterB) } : null;
  const pair = isRealMainEvent(main) ? surname(main.a.name) + " — " + surname(main.b.name) : null;
  const label = [number, pair].filter(Boolean).join(" ");
  if (!label) return `UFC, ${date}`;
  return number ? `${label}, ${date}` : `UFC: ${label}, ${date}`;
}
