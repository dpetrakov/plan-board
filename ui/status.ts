import { tr, language, locale } from "../i18n.ts";

import type { PlanEpic, PlanTask, PlanWave } from "../model";
import type { SessionState } from "../session-status";

export type Tone = "done" | "active" | "warn" | "blocked" | "waiting" | "review" | "idle";

export type StatusMark = { word: string; icon: string; tone: Tone; letter?: string };

const NEEDS_HUMAN = /^needs-human\s*:/i;
export const isNeedsHuman = (reason: string): boolean => NEEDS_HUMAN.test(reason.trim());

export const EPIC_STATUS: Record<string, StatusMark> = {
  done: { word: tr("Done", "Готово"), letter: "D", icon: "circle-check", tone: "done" },
  in_progress: { word: tr("In progress", "В работе"), letter: "I", icon: "circle-dot", tone: "active" },
  warning: { word: tr("Needs attention", "Требует внимания"), letter: "W", icon: "circle-alert", tone: "warn" },
  blocked: { word: tr("Blocked", "Заблокирован"), letter: "B", icon: "circle-slash", tone: "blocked" },
  pending: { word: tr("Pending", "Ожидает"), letter: "P", icon: "circle", tone: "idle" },
  other: { word: tr("Other", "Иное"), letter: "U", icon: "circle-help", tone: "idle" },
};
export const EPIC_ORDER = ["done", "in_progress", "warning", "blocked", "pending", "other"] as const;
export const HUMAN_MARK: StatusMark = { word: tr("Waiting for a person", "Ждёт человека"), letter: "B", icon: "hand", tone: "waiting" };

export function epicWaitsForHuman(epic: Pick<PlanEpic, "status" | "displayStatus" | "blockedReason" | "tasks">): boolean {
  if (epic.displayStatus !== "blocked") return false;
  if (epic.status === "blocked") return isNeedsHuman(epic.blockedReason);
  const blocked = epic.tasks.filter((task) => task.status === "blocked");
  return blocked.length > 0 && blocked.every((task) => isNeedsHuman(task.blockedReason));
}

export function epicKey(epic: Pick<PlanEpic, "displayStatus">): (typeof EPIC_ORDER)[number] {
  return (EPIC_STATUS[epic.displayStatus] ? epic.displayStatus : "other") as (typeof EPIC_ORDER)[number];
}

export function epicMark(epic: Pick<PlanEpic, "status" | "displayStatus" | "blockedReason" | "tasks">): StatusMark {
  if (epicWaitsForHuman(epic)) return HUMAN_MARK;
  return EPIC_STATUS[epicKey(epic)];
}

export function epicNote(epic: Pick<PlanEpic, "status" | "displayStatus">): string | null {
  if (epic.displayStatus === "blocked" && epic.status !== "blocked") return tr("All remaining tasks are blocked. Epic status in YAML: {0}.", "Все оставшиеся задачи заблокированы. В YAML статус эпика: {0}.", epic.status);
  if (epic.displayStatus === "warning") return tr("One task needs a human decision, and other work is available. Epic status in YAML: {0}.", "Есть задача, ожидающая человека, и доступная работа. В YAML статус эпика: {0}.", epic.status);
  return null;
}

export const TASK_STATUS: Record<string, StatusMark> = {
  done: { word: tr("Done", "Готово"), icon: "circle-check", tone: "done" },
  in_progress: { word: tr("In progress", "В работе"), icon: "circle-dot", tone: "active" },
  blocked: { word: tr("Blocked", "Заблокирована"), icon: "circle-slash", tone: "blocked" },
  pending: { word: tr("Pending", "Ожидает"), icon: "circle", tone: "idle" },
  cancelled: { word: tr("Cancelled", "Отменена"), icon: "circle-minus", tone: "idle" },
};

export function taskMark(task: Pick<PlanTask, "status" | "blockedReason">): StatusMark {
  if (task.status === "blocked" && isNeedsHuman(task.blockedReason)) return { ...HUMAN_MARK, letter: undefined };
  return TASK_STATUS[task.status] ?? { word: task.status || tr("Other", "Иное"), icon: "circle-help", tone: "idle" };
}

export function waveMark(wave: Pick<PlanWave, "status" | "humanBlocked">): StatusMark {
  switch (wave.status) {
    case "в работе": return { word: tr("In progress", "В работе"), icon: "circle-dot", tone: "active" };
    case "требует внимания": return { word: tr("Needs attention", "Требует внимания"), icon: "circle-alert", tone: "warn" };
    case "ждёт отсечки": return { word: tr("In review", "На приёмке"), icon: "clipboard-check", tone: "review" };
    case "заблокирована": return wave.humanBlocked > 0
      ? { word: tr("Waiting for a person", "Ждёт человека"), icon: "hand", tone: "waiting" }
      : { word: tr("Blocked", "Заблокирована"), icon: "circle-slash", tone: "blocked" };
    case "закрыта": return { word: tr("Closed", "Закрыта"), icon: "circle-check", tone: "done" };
    case "разложена, не начата": return { word: tr("Not started", "Не начата"), icon: "circle", tone: "idle" };
    case "не разложена": return { word: tr("No epics", "Без эпиков"), icon: "circle-dashed", tone: "idle" };
    default: return { word: wave.status || tr("Other", "Иное"), icon: "circle-help", tone: "idle" };
  }
}

export const WAVE_LEGEND: StatusMark[] = [
  waveMark({ status: "в работе", humanBlocked: 0 }),
  waveMark({ status: "требует внимания", humanBlocked: 1 }),
  waveMark({ status: "ждёт отсечки", humanBlocked: 0 }),
  waveMark({ status: "заблокирована", humanBlocked: 1 }),
  waveMark({ status: "заблокирована", humanBlocked: 0 }),
  waveMark({ status: "разложена, не начата", humanBlocked: 0 }),
  waveMark({ status: "не разложена", humanBlocked: 0 }),
  waveMark({ status: "закрыта", humanBlocked: 0 }),
];

export const CUTOFF_NAMES: Record<string, string> = {
  requirements: tr("Requirements", "Требования"), security: tr("Security", "Безопасность"), "code-quality": tr("Code", "Код"),
  "data-consistency": tr("Data", "Данные"), "docs-drift": tr("Documentation", "Документация"),
};
export function cutoffMark(state: string | undefined): StatusMark {
  switch (state) {
    case "passed": return { word: tr("passed", "пройдена"), icon: "check", tone: "done" };
    case "waived": return { word: tr("waived", "снята"), icon: "circle-minus", tone: "idle" };
    case "findings_open": return { word: tr("findings", "находки"), icon: "triangle-alert", tone: "warn" };
    default: return { word: tr("pending", "ожидается"), icon: "circle", tone: "idle" };
  }
}
export function demoMark(state: string | undefined): StatusMark {
  return state === "passed" ? { word: tr("passed", "пройдена"), icon: "check", tone: "done" } : { word: tr("pending", "ожидается"), icon: "circle", tone: "idle" };
}
export const isGateClosed = (state: string | undefined) => state === "passed" || state === "waived";

export const SESSION_STATES: Record<SessionState, { word: string; tone: Tone | null; say?: [string, string, string] }> = {
  working: { word: tr("Working", "Работает"), tone: "done" },
  "needs-input": { word: tr("Awaiting a reply", "Ждёт ответа"), tone: "waiting", say: [tr("awaiting a reply", "ждёт ответа"), tr("awaiting a reply", "ждут ответа"), tr("awaiting a reply", "ждут ответа")] },
  transition: { word: tr("Starting, queued, or stopping", "Запуск, очередь или остановка"), tone: "idle" },
  host: { word: tr("Waiting for host", "Ждёт хост"), tone: "warn" },
  error: { word: tr("Error", "Ошибка"), tone: "blocked", say: [tr("with errors", "с ошибкой"), tr("with errors", "с ошибкой"), tr("with errors", "с ошибкой")] },
  paused: { word: tr("Paused", "Пауза"), tone: null },
  archived: { word: tr("Archived", "В архиве"), tone: null },
  other: { word: tr("Unknown status", "Состояние неизвестно"), tone: null },
};
export const SESSION_ORDER: SessionState[] = ["working", "needs-input", "transition", "host", "error", "paused", "archived", "other"];

const plural = new Intl.PluralRules(language);

export function pluralWord(count: number, [one, few, many]: [string, string, string]): string {
  const form = plural.select(count);
  return form === "one" ? one : form === "few" ? few : many;
}

export function counted(count: number, forms: [string, string, string]): string {
  return `${new Intl.NumberFormat(locale).format(count)}\u00a0${pluralWord(count, forms)}`;
}
export const W = {
  epic: [tr("epic", "эпик"), tr("epics", "эпика"), tr("epics", "эпиков")] as [string, string, string],
  task: [tr("task", "задача"), tr("tasks", "задачи"), tr("tasks", "задач")] as [string, string, string],
  session: [tr("session", "сессия"), tr("sessions", "сессии"), tr("sessions", "сессий")] as [string, string, string],
  wave: [tr("wave", "волна"), tr("wave", "волны"), tr("waves", "волн")] as [string, string, string],
};
