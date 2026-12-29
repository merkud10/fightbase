import { MetrikaInternalLink } from "@/components/metrika-goal-link";
import type { selectArticleFollowup } from "@/lib/article-followup";
import { shortEventName } from "@/lib/bout-seo";
import { formatFightMethod, getDisplayName } from "@/lib/display";
import type { Locale } from "@/lib/locale-config";
import { localizePath } from "@/lib/locale-path";

type Props = {
  followup: NonNullable<ReturnType<typeof selectArticleFollowup>>;
  locale: Locale;
};

export function ArticleFollowup({ followup, locale }: Props) {
  const { fight, winner, resultPath, hasBreakdown } = followup;
  const { event, fighterA, fighterB, method, resultRound } = fight;
  const ru = locale === "ru";
  const heading = followup.useResultHeading
    ? (ru ? "Результат боя" : "Fight result")
    : (ru ? "Что произошло дальше" : "What happened next");
  const date = new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
  }).format(event.date);
  const result = winner ? `${ru ? "Победитель" : "Winner"} — ${getDisplayName(winner, locale)}` : ru ? "Ничья" : "Draw";
  const details = [
    result,
    formatFightMethod(method, locale),
    resultRound && resultRound > 0 && resultRound <= 5 ? `${ru ? "раунд" : "round"} ${resultRound}` : null
  ].filter(Boolean);
  const profile = (fighter: typeof fighterA) => (
    <MetrikaInternalLink goal="article_followup_fighter_click" href={localizePath(`/fighters/${fighter.slug}`, locale)}>
      {getDisplayName(fighter, locale)}
    </MetrikaInternalLink>
  );
  return (
    <aside className="article-followup" aria-labelledby="article-followup-title">
      <h3 id="article-followup-title">{heading}</h3>
      <div className="article-followup-meta">
        {shortEventName(event.name)} · <time dateTime={event.date.toISOString().slice(0, 10)}>{date}</time>
      </div>
      <div className="article-followup-pair">{profile(fighterA)} — {profile(fighterB)}</div>
      <div>{details.join(" · ")}</div>
      <MetrikaInternalLink className="article-followup-result" goal="article_followup_result_click" href={localizePath(resultPath, locale)}>
        {hasBreakdown ? (ru ? "Итог и разбор боя" : "Result and breakdown") : (ru ? "Результаты турнира" : "Event results")} →
      </MetrikaInternalLink>
    </aside>
  );
}
