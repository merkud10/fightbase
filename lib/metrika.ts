// Цели Яндекс.Метрики. Вызывается только из клиентских компонентов; на сервере — no-op.
// Имена целей регистрируются в кабинете Метрики как «JavaScript-событие»:
// push_subscribe_click, social_telegram_click, social_vk_click,
// share_telegram, share_vk, share_copy, prediction_telegram_click,
// home_prediction_click, home_event_click,
// event_prediction_click, prediction_next_click,
// fighter_prediction_click, fighter_event_click (нажатия, не подтверждённые загрузки).
// fighter_last_result_click, fighter_last_event_click, fighter_compare_click,
// fighter_peer_click, fighter_division_click, fighter_story_click,
// article_followup_result_click, article_followup_fighter_click.

import { METRIKA_ID } from "./metrika-config";

// Only retain the pending same-tab navigation until the next route change.
// Neither the URL nor the query string is sent as a custom visit parameter.
let pending: { path: string; goal: string; started: number } | null = null;

// Сторонний счётчик или заглушка блокировщика не должны прерывать переход.
function send(action: "reachGoal" | "params" | "hit", value: unknown) {
  if (!METRIKA_ID || typeof window === "undefined" || typeof window.ym !== "function") return false;
  try {
    window.ym(METRIKA_ID, action, value);
    return true;
  } catch {
    return false;
  }
}

export function trackDepthLink(goal: string, href: string) {
  pending = null;
  if (!METRIKA_ID || typeof window === "undefined" || typeof window.ym !== "function") return;
  if (!/^(fighter_|article_followup_)/.test(goal)) return;
  const destination = new URL(href, window.location.href);
  if (destination.origin !== window.location.origin || destination.pathname === window.location.pathname) return;
  if (send("params", { depth_click: { [goal]: 1 } })) {
    pending = { goal, path: destination.pathname, started: Date.now() };
  }
}

export function confirmDepthNavigation() {
  const link = pending;
  pending = null;
  if (!link || !METRIKA_ID || typeof window === "undefined" || Date.now() - link.started > 30_000) return;
  if (window.location.pathname === link.path) {
    send("params", { depth_open: { [link.goal]: 1 } });
  }
}

export function trackMetrikaPageHit() {
  if (typeof window !== "undefined") send("hit", window.location.href);
  confirmDepthNavigation();
}

export function reachMetrikaGoal(goal: string) {
  send("reachGoal", goal);
}
