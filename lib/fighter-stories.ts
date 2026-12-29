import { firstFullNameMatch, mentionsFighterFullName, type MentionFighter } from "./fighter-mentions";

type Story = { title: string; excerpt: string; publishedAt: Date };

// Сначала свежие материалы с героем в заголовке или лиде. Старое
// прямое упоминание не должно вытеснить все недавние публикации.
export function prioritizeStories<T extends Story>(fighter: MentionFighter, stories: T[]) {
  const day = 86_400_000;
  return stories.map(story => {
    const boost = mentionsFighterFullName(fighter, story.title) ? 30 :
      mentionsFighterFullName(fighter, story.excerpt) ? 14 : 0;
    return { story, score: story.publishedAt.getTime() + boost * day };
  }).sort((a, b) => b.score - a.score).map(item => item.story);
}

// У дайджеста заголовок часто про другого участника. Показываем читателю
// фразу из текста с именем спортсмена, без генерации новых утверждений.
export function fighterMentionExcerpt(fighter: MentionFighter, parts: readonly string[]) {
  for (const part of parts) {
    const sentences = part.replace(/\*\*/g, "").split(/\n+|(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      const text = sentence.trim().replace(/\s+/g, " ");
      const match = firstFullNameMatch(fighter, text);
      if (!match) continue;
      if (text.length <= 180) return text;
      const start = Math.max(0, Math.min(match.index - 55, text.length - 175));
      const excerpt = text.slice(start, start + 175);
      return (start ? "…" : "") + excerpt.trim() + (start + 175 < text.length ? "…" : "");
    }
  }
  return null;
}
