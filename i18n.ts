export type Language = "en" | "ru";

const key = "plan-board:language:v1";
const sharedKey = "bb-workbench:lang:v1";

function initialLanguage(): Language {
  try {
    const stored = globalThis.localStorage?.getItem(key) ?? globalThis.localStorage?.getItem(sharedKey);
    if (stored === "ru" || stored === "en") return stored;
  } catch { /* Storage may be unavailable in the server or disabled by the browser. */ }
  return typeof process !== "undefined" && process.env?.PLAN_BOARD_LANG === "ru" ? "ru" : "en";
}

export const language = initialLanguage();
export const locale = language === "ru" ? "ru-RU" : "en-US";

// Reload the window so bb-registered labels and the panel use the same language.
export function chooseLanguage(next: Language): void {
  if (next === language || (next !== "en" && next !== "ru")) return;
  globalThis.localStorage.setItem(key, next);
  globalThis.location.reload();
}

export function tr(en: string, ru: string, ...args: unknown[]): string {
  return (language === "ru" ? ru : en).replace(/\{(\d+)\}/g,
    (match, i) => Number(i) < args.length ? String(args[Number(i)]) : match);
}

const projectionStatuses: Record<string, string> = {
  "не разложена": "no epics", "разложена, не начата": "planned, not started",
  "в работе": "in progress", "требует внимания": "needs attention",
  "заблокирована": "blocked", "ждёт отсечки": "awaiting gate", "закрыта": "closed",
  "не разложен": "not planned", "не начат": "not started", "закрыт": "closed",
};
export function displayProjectionStatus(value: string): string {
  return language === "ru" || !Object.hasOwn(projectionStatuses, value) ? value : projectionStatuses[value];
}
