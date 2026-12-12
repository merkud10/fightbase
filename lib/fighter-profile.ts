import type { Locale } from "@/lib/locale-config";

export function fightOutcome(result: string, locale: Locale) {
  const ru = locale === "ru";
  switch (result.trim().toLowerCase()) {
    case "победа": case "win": case "w": return { tone: "win", mark: ru ? "В" : "W", label: ru ? "Победа" : "Win" };
    case "поражение": case "loss": case "l": return { tone: "loss", mark: ru ? "П" : "L", label: ru ? "Поражение" : "Loss" };
    case "ничья": case "draw": case "d": return { tone: "draw", mark: ru ? "Н" : "D", label: ru ? "Ничья" : "Draw" };
    case "несостоявшийся бой": case "no contest": case "nc":
      return { tone: "nc", mark: "NC", label: ru ? "Несостоявшийся бой" : "No contest" };
    default: return { tone: "unknown", mark: "?", label: ru ? result : "Unconfirmed" };
  }
}

type WinData = {
  record: string;
  winsByKnockout: number | null;
  winsBySubmission: number | null;
  winsByDecision: number | null;
};

// A missing method or a stale record makes a share of career wins misleading.
export function winBreakdown(fighter: WinData, locale: Locale) {
  const ru = locale === "ru";
  const methods = [
    { label: ru ? "Нокауты" : "KO/TKO", wins: fighter.winsByKnockout },
    { label: ru ? "Сабмишены" : "Submissions", wins: fighter.winsBySubmission },
    { label: ru ? "Решения" : "Decisions", wins: fighter.winsByDecision }
  ];
  const total = Number(fighter.record.trim().match(/^(\d+)\s*[-–—]\s*\d+/)?.[1]);
  if (!total || methods.some(m => m.wins == null || m.wins < 0 || !Number.isInteger(m.wins))) return [];
  if (methods.reduce((sum, m) => sum + m.wins!, 0) !== total) return [];
  return methods.map(m => ({ label: m.label, wins: m.wins!, share: 100 * m.wins! / total }));
}

// History is newest first and may cover only part of a career.
export function currentRun(history: ReadonlyArray<{ result: string }>) {
  const latest = history[0];
  if (!latest) return null;
  const tone = fightOutcome(latest.result, "ru").tone;
  if (tone !== "win" && tone !== "loss") return null;
  let count = 0;
  for (const fight of history) {
    if (fightOutcome(fight.result, "ru").tone !== tone) break;
    count++;
  }
  return count >= 2 ? { tone, count } : null;
}
