import { MetrikaInternalLink } from "@/components/metrika-goal-link";
import { getArticleHref } from "@/lib/article-routes";
import type { getFighterStories } from "@/lib/db/fighter-stories";
import type { Locale } from "@/lib/locale-config";
import { localizePath } from "@/lib/locale-path";

type Stories = Awaited<ReturnType<typeof getFighterStories>>["featured"];

export function FighterStories({ stories, locale }: { stories: Stories; locale: Locale }) {
  if (!stories.length) return null;
  const date = new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Moscow"
  });
  return (
    <section className="athlete-stories">
      <h2>{locale === "ru" ? "О бойце в материалах FightBase" : "In the news"}</h2>
      {stories.map(story => (
        <MetrikaInternalLink key={story.id} goal="fighter_story_click"
          href={localizePath(getArticleHref(story.category, story.slug), locale)}>
          <time dateTime={story.publishedAt.toISOString()}>{date.format(story.publishedAt)}</time>
          <strong>{story.context || story.title}</strong>
          {story.context && <span>{story.title}</span>}
        </MetrikaInternalLink>
      ))}
    </section>
  );
}
