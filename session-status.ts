import { tr } from "./i18n.ts";
export type SessionState = "working" | "needs-input" | "transition" | "host" | "error" | "paused" | "archived" | "other";

export type SessionStatusInput = {
  status: string;
  runtimeStatus: string;
  hasPendingInteraction: boolean;
  queuedWork: string;
  archived: boolean;
};

export function sessionStatus(session: SessionStatusInput): { state: SessionState; label: string } {
  if (session.archived) return { state: "archived", label: tr("archived", "в архиве") };
  if (session.status === "error" || session.runtimeStatus === "error" || session.queuedWork === "failed")
    return { state: "error", label: tr("error", "ошибка") };
  if (session.hasPendingInteraction) return { state: "needs-input", label: tr("awaiting a reply", "ожидает ответа") };
  if (session.runtimeStatus === "waiting-for-host") return { state: "host", label: tr("waiting for host", "ожидает хост") };
  if (session.runtimeStatus === "host-reconnecting") return { state: "host", label: tr("host reconnecting", "хост переподключается") };
  if (session.status === "active" || session.runtimeStatus === "active") return { state: "working", label: tr("working", "работает") };
  if (session.queuedWork === "waiting") return { state: "transition", label: tr("queued", "в очереди") };
  if (session.runtimeStatus === "provisioning") return { state: "transition", label: tr("preparing environment", "готовит окружение") };
  if (session.status === "starting" || session.runtimeStatus === "starting") return { state: "transition", label: tr("starting", "запускается") };
  if (session.status === "stopping" || session.runtimeStatus === "stopping") return { state: "transition", label: tr("stopping", "останавливается") };
  if (session.status === "pending" || session.runtimeStatus === "pending") return { state: "transition", label: tr("waiting to start", "ожидает запуска") };
  if (session.status === "idle" || session.runtimeStatus === "idle") return { state: "paused", label: tr("paused", "пауза") };
  return { state: "other", label: tr("unknown status", "состояние неизвестно") };
}
