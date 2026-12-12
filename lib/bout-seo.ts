import { getDisplayName } from "@/lib/display";
import { surname } from "@/lib/event-seo";

export function shortEventName(name: string) {
  return name.trim().match(/^UFC\s+(?:\d+|Fight Night(?:\s+\d+)?|on ESPN(?:\s+\d+)?)/i)?.[0] || (name.split(":")[0] || name).trim();
}

export function boutDate(date: Date, year = false) {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "UTC", day: "numeric", month: "long", ...(year ? { year: "numeric" } : {})
  }).format(date).replace(/\s+г\.$/, "");
}

type Side = { name: string; nameRu?: string | null };
type Bout = {
  fighterA: Side; fighterB: Side; fighterAId: string; fighterBId: string;
  event: { name: string; date: Date };
  status: string; resultType: string | null; winnerFighterId: string | null;
};

export function boutSeo(fight: Bout) {
  const a = getDisplayName(fight.fighterA, "ru");
  const b = getDisplayName(fight.fighterB, "ru");
  const pair = surname(a) === surname(b) ? a + " — " + b : surname(a) + " — " + surname(b);
  const event = shortEventName(fight.event.name);
  const winner = fight.winnerFighterId === fight.fighterAId ? a : fight.winnerFighterId === fight.fighterBId ? b : null;
  const result = fight.status !== "completed" ? null
    : fight.resultType === "draw" ? "Ничья"
    : fight.resultType === "no_contest" ? "Бой признан несостоявшимся"
    : fight.resultType === "win" && winner ? "Победа — " + winner : null;
  const topic = result ? "результат боя" : "прогноз на бой";
  const headline = pair + ": " + topic + " " + event + ", " + boutDate(fight.event.date, !!result);
  const summary = result ? result + ". Прогноз FightBase до боя и статистика соперников."
    : "Прогноз FightBase, шансы на победу и сравнение статистики бойцов.";
  return {
    headline,
    titleTag: headline,
    metaDescription: a + " — " + b + ", " + event + ", " + boutDate(fight.event.date, true) + ". " + summary
  };
}
