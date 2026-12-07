import { tr } from "../i18n.ts";
/**
 * Where a plan object lives now (EP-035-T03). The file tab keeps the id of the wave, epic or task it shows; when its
 * file is gone (an epic closed into epics/archive/, a wave renamed) the object is looked up by that id in the current
 * projection — archive included — and opened at its new path and line. Pure: no I/O, used by the server and the tab.
 */
import type { PlanProjection } from "../model";

export type PlanObjectKind = "wave" | "epic" | "task";
export type PlanRef = { kind?: PlanObjectKind; id: string };
export type PlanLocation = { kind: PlanObjectKind; id: string; path: string; line: number; title: string; archived: boolean };
/** The part of a file-tab target the lookup needs (older targets have no `ref`). */
export type FileTargetLike = { path: string; line: number; title: string; ref?: PlanRef };

const ID = /^[A-Za-z][\w.-]*$/;
const KINDS: readonly PlanObjectKind[] = ["wave", "epic", "task"];

export function isPlanRef(value: unknown): value is PlanRef {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const ref = value as PlanRef;
  return typeof ref.id === "string" && ID.test(ref.id)
    && (ref.kind === undefined || KINDS.includes(ref.kind));
}

/** The object `ref` names in the projection, or null when the plan no longer has it. */
export function locatePlanObject(plan: Pick<PlanProjection, "waves">, ref: PlanRef): PlanLocation | null {
  const any = ref.kind === undefined;
  for (const wave of plan.waves) {
    if ((any || ref.kind === "wave") && wave.id === ref.id)
      return { kind: "wave", id: wave.id, path: wave.path, line: 1, title: `${wave.id} · ${wave.summary}`, archived: wave.path.includes("/archive/") };
    for (const epic of wave.epics) {
      if ((any || ref.kind === "epic") && epic.id === ref.id)
        return { kind: "epic", id: epic.id, path: epic.path, line: epic.line, title: `${epic.id} · ${epic.summary}`, archived: epic.archived };
      if (any || ref.kind === "task") {
        const task = epic.tasks.find((item) => item.id === ref.id);
        if (task) return { kind: "task", id: task.id, path: epic.path, line: task.line, title: `${task.id} · ${task.title}`, archived: epic.archived };
      }
    }
  }
  return null;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function lineOf(content: string, pattern: RegExp): number | null {
  const match = pattern.exec(content);
  return match ? content.slice(0, match.index).split("\n").length : null;
}

/** Line of the object in a file's text (the same patterns as the projection), or null when the file has no such object. */
export function lineInContent(content: string, ref: PlanRef): number | null {
  const id = escape(ref.id);
  const value = `['"]?${id}['"]?\\s*(?:#.*)?$`;
  const patterns: Record<PlanObjectKind, RegExp> = {
    task: new RegExp(`^\\s*-\\s+id:\\s*${value}`, "m"),
    epic: new RegExp(`^epic:\\s*${value}`, "m"),
    wave: new RegExp(`^wave:\\s*${value}`, "m"),
  };
  for (const kind of ref.kind ? [ref.kind] : KINDS) {
    const line = lineOf(content, patterns[kind]);
    if (line !== null) return kind === "wave" ? 1 : line;
  }
  return null;
}

/** The object a line of a plan file starts: `- id: X` (task), `epic: X`, `wave: X`. */
function refAtLine(content: string, line: number): PlanRef | null {
  const text = content.split("\n")[line - 1] ?? "";
  const value = (match: RegExpMatchArray | null) => match?.[1] && ID.test(match[1]) ? match[1] : null;
  const task = value(text.match(/^\s*-\s+id:\s*['"]?([^'"\s#]+)/));
  if (task) return { kind: "task", id: task };
  const epic = value(text.match(/^epic:\s*['"]?([^'"\s#]+)/));
  if (epic) return { kind: "epic", id: epic };
  const wave = value(text.match(/^wave:\s*['"]?([^'"\s#]+)/));
  return wave ? { kind: "wave", id: wave } : null;
}

/**
 * The object a file-tab target is about. Targets opened by this version carry `ref`; older ones (tabs opened before
 * the update) are read back from what they have: the title the board gave them («EP-028-T01 · …»), the line of the last
 * successful read, then the file name (epics/EP-028.yaml → epic EP-028, plan/waves/W-06b.yaml → wave W-06b).
 */
export function refFromTarget(target: FileTargetLike, lastContent?: string | null): PlanRef | null {
  if (isPlanRef(target.ref)) return target.ref;
  // An epic file holds the epic and its tasks: the kind stays open, ids are unique across the plan.
  const titled = target.title.match(/^(\S+) · /)?.[1];
  if (titled && ID.test(titled)) return target.path.startsWith("plan/waves/") ? { kind: "wave", id: titled } : { id: titled };
  if (lastContent) {
    const atLine = refAtLine(lastContent, target.line);
    if (atLine) return atLine;
  }
  const base = target.path.split("/").pop()?.replace(/\.yaml$/, "") ?? "";
  if (!ID.test(base) || base.startsWith("_")) return null;
  if (target.path.startsWith("plan/waves/")) return { kind: "wave", id: base };
  if (target.path.startsWith("epics/")) return { kind: "epic", id: base };
  return null;
}

export function classifyReadFailure(message: string): "missing" | "invalid" | "transient" {
  if (/HTTP 404|Path does not exist|ENOENT|no such file or directory/i.test(message)) return "missing";
  if (/не входит в план/.test(message)) return "invalid";
  return "transient";
}

const NOUN: Record<PlanObjectKind, string> = { wave: tr("Waves", "Волны"), epic: tr("Epic", "Эпика"), task: tr("Task", "Задачи") };

export function goneText(ref: PlanRef): string {
  const kind = ref.kind ?? (/^W-/i.test(ref.id) ? "wave" : /-T\d+[a-z]?$/i.test(ref.id) ? "task" : /^EP-/i.test(ref.id) ? "epic" : undefined);
  return kind ? tr("{0} {1} is no longer in the plan", "{0} {1} больше нет в плане", NOUN[kind], ref.id) : tr("{0} is no longer in the plan", "{0} больше нет в плане", ref.id);
}
