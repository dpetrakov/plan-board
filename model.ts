import { tr } from "./i18n.ts";
import { parseDocument } from "yaml";

export const CUTOFF_TRACKS = [
  "requirements",
  "security",
  "code-quality",
  "data-consistency",
  "docs-drift",
] as const;

export type SourceFile = { path: string; content: string };
export type PlanTask = { id: string; title: string; status: string; blockedReason: string; line: number };
export type PlanEpic = {
  id: string;
  summary: string;
  status: string;
  displayStatus: string;
  stream: string;
  wave: string;
  archived: boolean;
  path: string;
  line: number;
  blockedReason: string;
  dependsOn: string[];
  tasks: PlanTask[];
};
export type PlanWave = {
  id: string;
  summary: string;
  release: string;
  status: string;
  path: string;
  dependsOn: string[];
  waitingFor: string[];
  cutoff: Record<string, string>;
  demo: string;
  done: number;
  total: number;
  archived: number;
  inProgress: number;
  blocked: number;
  humanBlocked: number;
  actionable: number;
  /** Time control (optional YAML): week of the release by which the wave should close, day budget, what to cut first. */
  targetWeek: number | null;
  appetiteDays: number | null;
  cutFirst: string[];
  /** Derived: release start_date + target_week * 7 - 1 days (ISO date); null without a start date or target week. */
  dueDate: string | null;
  /** Derived: days past dueDate while the wave is not closed; 0 otherwise. */
  lateDays: number;
  epics: PlanEpic[];
};
export type PlanRelease = {
  id: string;
  /** Development start (optional YAML `start_date`, ISO date); week 1 starts on it. */
  startDate: string | null;
  status: string;
  waves: number;
  doneEpics: number;
  totalEpics: number;
};
export type PlanProjection = {
  releases: PlanRelease[];
  waves: PlanWave[];
  errors: string[];
};
export type BuildPlanOptions = {
  /** Today's date for lag (ISO `YYYY-MM-DD`); defaults to the local calendar date of the process. */
  today?: string;
};

type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) => typeof value === "string" ? value : "";
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

const DAY_MS = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Calendar day number (days since 1970-01-01) of an ISO date, or null if the text is not a real date. */
function dayNumber(text: string): number | null {
  const match = ISO_DATE.exec(text);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const back = new Date(time);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null;
  return time / DAY_MS;
}
const isoOfDay = (days: number) => new Date(days * DAY_MS).toISOString().slice(0, 10);
const pad = (value: number) => String(value).padStart(2, "0");
/** Local calendar date of the process as ISO `YYYY-MM-DD`. */
export function localIsoDate(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Optional ISO date field: absent or null — null; a real `YYYY-MM-DD` (or a YAML timestamp) — the date; otherwise an error. */
function optionalDate(doc: RecordValue, key: string, where: string, errors: string[]): string | null {
  const value = doc[key];
  if (value === undefined || value === null) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === "string" && dayNumber(value) !== null) return value;
  errors.push(tr("{0}: {1} must be a YYYY-MM-DD date", "{0}: {1} должен быть датой YYYY-MM-DD", where, key));
  return null;
}
/** Optional positive integer field: absent or null — null; otherwise an error unless it is an integer ≥ 1. */
function optionalPositiveInt(doc: RecordValue, key: string, where: string, errors: string[]): number | null {
  const value = doc[key];
  if (value === undefined || value === null) return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) return value;
  errors.push(tr("{0}: {1} must be an integer of at least 1", "{0}: {1} должен быть целым числом не меньше 1", where, key));
  return null;
}
/** Optional list of strings: absent or null — empty; otherwise an error unless every item is a non-empty string. */
function optionalStrings(doc: RecordValue, key: string, where: string, errors: string[]): string[] {
  const value = doc[key];
  if (value === undefined || value === null) return [];
  if (Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim() !== "")) return value as string[];
  errors.push(tr("{0}: {1} must be a list of strings", "{0}: {1} должен быть списком строк", where, key));
  return [];
}

/** Due date of a wave: the last day of its target week counted from the release start (week 1 = the first 7 days). */
export function waveDueDate(startDate: string | null, targetWeek: number | null): string | null {
  if (startDate === null || targetWeek === null) return null;
  const start = dayNumber(startDate);
  return start === null ? null : isoOfDay(start + targetWeek * 7 - 1);
}
/** Days a wave is past its due date: 0 when closed, without a due date, or not yet past it. */
export function waveLateDays(dueDate: string | null, closed: boolean, today: string): number {
  if (closed || dueDate === null) return 0;
  const due = dayNumber(dueDate);
  const now = dayNumber(today);
  return due === null || now === null || now <= due ? 0 : now - due;
}

function lineOf(content: string, pattern: RegExp): number {
  const match = pattern.exec(content);
  return match ? content.slice(0, match.index).split("\n").length : 1;
}

function taskLine(content: string, id: string): number {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return lineOf(content, new RegExp(`^\\s*-\\s+id:\\s*['\"]?${escaped}['\"]?\\s*(?:#.*)?$`, "m"));
}

function epicDisplayStatus(status: string, tasks: PlanTask[]): string {
  if (status !== "in_progress") return status;
  const remaining = tasks.filter((task) => task.status !== "done" && task.status !== "cancelled");
  if (remaining.length > 0 && remaining.every((task) => task.status === "blocked")) return "blocked";
  return remaining.some(isHumanBlockedTask) && remaining.some((task) => task.status === "pending" || task.status === "in_progress") ? "warning" : status;
}

function isHumanBlockedTask(task: PlanTask): boolean {
  return task.status === "blocked" && /^needs-human\s*:/i.test(task.blockedReason.trim());
}

function hasHumanBlocker(epic: PlanEpic): boolean {
  return (epic.status === "blocked" && /^needs-human\s*:/i.test(epic.blockedReason.trim()))
    || epic.tasks.some(isHumanBlockedTask);
}

function isEpicActionable(epic: PlanEpic, byEpic: Map<string, PlanEpic>, wave: PlanWave): boolean {
  if (epic.status === "done" || epic.status === "blocked") return false;
  if (epic.status === "in_progress" && epic.tasks.some((task) => task.status === "pending" || task.status === "in_progress")) return true;
  if (wave.waitingFor.length > 0) return false;
  if (epic.dependsOn.some((id) => byEpic.get(id)?.status !== "done")) return false;
  if (epic.status === "pending") return epic.tasks.length === 0 || epic.tasks.some((task) => task.status === "pending" || task.status === "in_progress");
  return epic.status === "in_progress" && epic.tasks.length > 0 && epic.tasks.every((task) => task.status === "done" || task.status === "cancelled");
}

function waveStatus(wave: PlanWave): string {
  if (wave.total === 0) return "не разложена";
  const statuses = new Set(wave.epics.map((epic) => epic.displayStatus));
  if (statuses.size === 1 && statuses.has("done")) {
    const cutoffPassed = CUTOFF_TRACKS.every((track) =>
      ["passed", "waived"].includes(wave.cutoff[track] ?? ""),
    );
    return cutoffPassed && wave.demo === "passed" ? "закрыта" : "ждёт отсечки";
  }
  if (wave.humanBlocked > 0) return wave.actionable > 0 ? "требует внимания" : "заблокирована";
  if (statuses.size === 1 && statuses.has("pending")) return "разложена, не начата";
  if (statuses.size === 1 && statuses.has("blocked")) return "заблокирована";
  return "в работе";
}

function orderWaves(waves: PlanWave[], errors: string[]): PlanWave[] {
  const byId = new Map(waves.map((wave) => [wave.id, wave]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const result: PlanWave[] = [];
  function visit(wave: PlanWave) {
    if (visited.has(wave.id)) return;
    if (visiting.has(wave.id)) {
      errors.push(tr("Wave dependency cycle at {0}", "Цикл зависимостей волн у {0}", wave.id));
      return;
    }
    visiting.add(wave.id);
    for (const dependency of wave.dependsOn) {
      const parent = byId.get(dependency);
      if (parent) visit(parent);
      else errors.push(tr("{0}: unknown wave {1}", "{0}: неизвестная волна {1}", wave.id, dependency));
    }
    visiting.delete(wave.id);
    visited.add(wave.id);
    result.push(wave);
  }
  for (const wave of [...waves].sort((a, b) => a.id.localeCompare(b.id))) visit(wave);
  return result;
}

/**
 * Parsed YAML by file content (W-06b): the board re-reads the plan every 30 s and most files (the archive, finished
 * waves) never change, so an unchanged file is not parsed again. The cached value is never mutated by the projection.
 */
const parsedByContent = new Map<string, { value: unknown } | { error: string }>();
function parseYaml(content: string): { value: unknown } | { error: string } {
  const cached = parsedByContent.get(content);
  if (cached) return cached;
  let result: { value: unknown } | { error: string };
  try {
    const parsed = parseDocument(content, { uniqueKeys: true });
    if (parsed.errors.length) throw parsed.errors[0];
    result = { value: parsed.toJS() };
  } catch (cause) {
    result = { error: cause instanceof Error ? cause.message : String(cause) };
  }
  if (parsedByContent.size >= 2000) parsedByContent.clear();
  parsedByContent.set(content, result);
  return result;
}

/** Read-only projection over the project's YAML. Source files remain authoritative. */
export function buildPlan(files: SourceFile[], options: BuildPlanOptions = {}): PlanProjection {
  const today = options.today ?? localIsoDate();
  const errors: string[] = [];
  /** Release id → its start date (null when not set). */
  const releases = new Map<string, string | null>();
  const waves: PlanWave[] = [];
  const epics: PlanEpic[] = [];

  for (const file of files) {
    if (!file.path.endsWith(".yaml")) continue;
    const parsed = parseYaml(file.content);
    if ("error" in parsed) {
      errors.push(`${file.path}: ${parsed.error}`);
      continue;
    }
    const doc = parsed.value;
    if (!isRecord(doc)) {
      errors.push(tr("{0}: expected a YAML object", "{0}: корень YAML должен быть объектом", file.path));
      continue;
    }
    if (file.path.startsWith("plan/releases/")) {
      const id = str(doc.release);
      if (id) releases.set(id, optionalDate(doc, "start_date", file.path, errors));
      else errors.push(tr("{0}: missing release", "{0}: нет release", file.path));
    } else if (file.path.startsWith("plan/waves/")) {
      const id = str(doc.wave);
      if (!id) { errors.push(tr("{0}: missing wave", "{0}: нет wave", file.path)); continue; }
      waves.push({
        id, summary: str(doc.summary), release: str(doc.release), status: "",
        path: file.path, dependsOn: strings(doc.depends_on), waitingFor: [],
        cutoff: isRecord(doc.cutoff) ? Object.fromEntries(Object.entries(doc.cutoff).map(([key, value]) => [key, str(value)])) : {},
        demo: str(doc.demo), done: 0, total: 0, archived: 0, inProgress: 0, blocked: 0, humanBlocked: 0, actionable: 0,
        targetWeek: optionalPositiveInt(doc, "target_week", file.path, errors),
        appetiteDays: optionalPositiveInt(doc, "appetite_days", file.path, errors),
        cutFirst: optionalStrings(doc, "cut_first", file.path, errors),
        dueDate: null, lateDays: 0, epics: [],
      });
    } else if (file.path.startsWith("epics/") && !file.path.endsWith("_template.yaml")) {
      const id = str(doc.epic);
      if (!id) { errors.push(tr("{0}: missing epic", "{0}: нет epic", file.path)); continue; }
      if (id === "EP-DEBT" || /^EP-DEBT-\d+$/.test(id)) continue;
      const tasks = Array.isArray(doc.tasks) ? doc.tasks.filter(isRecord).map((task) => ({
        id: str(task.id), title: str(task.title), status: str(task.status),
        blockedReason: str(task.blocked_reason),
        line: taskLine(file.content, str(task.id)),
      })) : [];
      const status = str(doc.status);
      const archived = file.path.startsWith("epics/archive/");
      const gate = isRecord(doc.release_gate) ? doc.release_gate : {};
      if (archived && (doc.status !== "done" || gate.verdict !== "ready"))
        errors.push(tr("{0}: archived epic is not closed", "{0}: архивный эпик не закрыт", file.path));
      epics.push({
        id, summary: str(doc.summary), status, displayStatus: epicDisplayStatus(status, tasks), stream: str(doc.stream),
        wave: str(doc.wave), archived, path: file.path,
        line: lineOf(file.content, /^epic:/m), blockedReason: str(doc.blocked_reason),
        dependsOn: strings(doc.depends_on), tasks,
      });
    }
  }

  const byWave = new Map(waves.map((wave) => [wave.id, wave]));
  for (const epic of epics) {
    const wave = byWave.get(epic.wave);
    if (!wave) { errors.push(tr("{0}: unknown wave {1}", "{0}: неизвестная волна {1}", epic.path, epic.wave || tr("(empty)", "(пусто)"))); continue; }
    wave.epics.push(epic);
  }
  const orderedWaves = orderWaves(waves, errors);
  const byEpic = new Map(epics.map((epic) => [epic.id, epic]));
  for (const wave of orderedWaves) {
    wave.epics.sort((a, b) => a.id.localeCompare(b.id));
    wave.total = wave.epics.length;
    wave.done = wave.epics.filter((epic) => epic.displayStatus === "done").length;
    wave.archived = wave.epics.filter((epic) => epic.archived).length;
    wave.inProgress = wave.epics.filter((epic) => epic.displayStatus === "in_progress" || epic.displayStatus === "warning").length;
    wave.blocked = wave.epics.filter((epic) => epic.displayStatus === "blocked").length;
    wave.humanBlocked = wave.epics.filter(hasHumanBlocker).length;
    wave.waitingFor = wave.dependsOn.filter((id) => byWave.get(id)?.status !== "закрыта");
    wave.actionable = wave.epics.filter((epic) => isEpicActionable(epic, byEpic, wave)).length;
    wave.status = waveStatus(wave);
    wave.dueDate = waveDueDate(releases.get(wave.release) ?? null, wave.targetWeek);
    wave.lateDays = waveLateDays(wave.dueDate, wave.status === "закрыта", today);
    if (wave.release && !releases.has(wave.release)) errors.push(tr("{0}: unknown release {1}", "{0}: неизвестный релиз {1}", wave.path, wave.release));
  }
  const releaseRows = [...releases.keys()].sort().map((id) => {
    const own = waves.filter((wave) => wave.release === id);
    const statuses = new Set(own.map((wave) => wave.status));
    const status = own.length === 0 ? "не разложен"
      : statuses.size === 1 && statuses.has("закрыта") ? "закрыт"
      : [...statuses].every((s) => s === "не разложена" || s === "разложена, не начата") ? "не начат" : "в работе";
    return { id, startDate: releases.get(id) ?? null, status, waves: own.length,
      doneEpics: own.reduce((n, wave) => n + wave.done, 0),
      totalEpics: own.reduce((n, wave) => n + wave.total, 0) };
  });
  return { releases: releaseRows, waves: orderedWaves, errors };
}
