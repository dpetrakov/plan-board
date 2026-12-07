import { tr } from "./i18n.ts";

import { parseDocument } from "yaml";
import type { PlanProjection, PlanWave, SourceFile } from "./model";
import { attentionWave } from "./lib/attention.ts";

export const PROCESSES_FILE = "processes.yaml";
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export type ColumnId = "new" | "in_work" | "waiting_owner" | "blocked" | "closed";
export const FLOW_COLUMNS: { id: ColumnId; title: string }[] = [
  { id: "new", title: tr("New", "Новое") },
  { id: "in_work", title: tr("In progress", "В работе") },
  { id: "waiting_owner", title: tr("Needs owner decision", "Ждёт решения владельца") },
  { id: "blocked", title: tr("Stalled", "Застряло") },
  { id: "closed", title: tr("Closed in the last 7 days", "Закрыто за 7 дней") },
];

export type ProcessKind = "delegation" | "generic";
const COLUMN_OF: Record<ProcessKind, Record<string, ColumnId>> = {
  delegation: { assigned: "new", in_work: "in_work", returned: "in_work", to_accept: "waiting_owner", blocked: "blocked", accepted: "closed", cancelled: "closed" },
  generic: { new: "new", in_work: "in_work", waiting_owner: "waiting_owner", blocked: "blocked", done: "closed", cancelled: "closed" },
};
export const processStatuses = (kind: ProcessKind): string[] => Object.keys(COLUMN_OF[kind]);
export const columnOf = (kind: ProcessKind, status: string): ColumnId | null => COLUMN_OF[kind][status] ?? null;

const DONE = "done";

export type WeekTime = { day: number; hour: number; minute: number; text: string };
export type Cadence = { every: "week"; due: WeekTime; prefer: WeekTime | null };
export type Norm =
  | { kind: "max_hours" | "stale_hours"; hours: number; statuses: string[]; label: string }
  | { kind: "due"; statuses: string[] | null; label: string }
  | { kind: "missing_period"; label: string };
export type ProcessDef = { id: string; title: string; items: string; dir: string; kind: ProcessKind; norms: Norm[]; cadence: Cadence | null };
export type Direction = { id: string; title: string; goal: string | null; projects: string[] };
export type ProcessConfig = { timezone: string; directions: Direction[]; processes: ProcessDef[] };

type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const SLUG = /^[a-z0-9][a-z0-9_-]*$/;
const ITEMS = /^([a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*)\/\*\.yaml$/;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const NORM_KEYS = new Set(["status", "max_hours", "stale_hours", "due", "missing_period", "label"]);
const NORM_RULES = ["max_hours", "stale_hours", "due", "missing_period"] as const;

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
    result = { error: cause instanceof Error ? cause.message.split("\n")[0] : String(cause) };
  }
  if (parsedByContent.size >= 2000) parsedByContent.clear();
  parsedByContent.set(content, result);
  return result;
}

export function isProcessBoardFile(content: string): boolean {
  return /^kind:\s*["']?process-board["']?\s*(?:#.*)?$/m.test(content);
}

function validTimezone(zone: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); return true; } catch { return false; }
}
function weekTime(value: unknown): WeekTime | null {
  const match = /^(mon|tue|wed|thu|fri|sat|sun) (\d{2}):(\d{2})$/.exec(text(value));
  if (!match) return null;
  const [hour, minute] = [Number(match[2]), Number(match[3])];
  if (hour > 23 || minute > 59) return null;
  return { day: DAYS.indexOf(match[1]), hour, minute, text: match[0] };
}

export function parseProcessConfig(content: string, where = PROCESSES_FILE): { config: ProcessConfig | null; errors: string[] } {
  const errors: string[] = [];
  const fail = (message: string) => errors.push(`${where}: ${message}`);
  const parsed = parseYaml(content);
  if ("error" in parsed) return { config: null, errors: [`${where}: ${parsed.error}`] };
  const doc = parsed.value;
  if (!isRecord(doc)) return { config: null, errors: [tr("{0}: expected a YAML object", "{0}: корень YAML должен быть объектом", where)] };
  if (doc.kind !== "process-board") return { config: null, errors: [tr("{0}: kind must be process-board", "{0}: kind должен быть process-board", where)] };
  if (doc.version !== 1) fail(tr("version must be 1", "version должен быть 1"));
  let timezone = text(doc.timezone);
  if (!timezone || !validTimezone(timezone)) {
    fail(tr("timezone must be an IANA zone (e.g. Europe/London), not “{0}”; using UTC", "timezone должен быть часовым поясом IANA (Europe/Moscow), а не «{0}»; считаю в UTC", timezone));
    timezone = "UTC";
  }

  const directions: Direction[] = [];
  const projectDirection = new Map<string, string>();
  if (doc.directions !== undefined && !Array.isArray(doc.directions)) fail(tr("directions must be a list", "directions должен быть списком"));
  for (const [index, item] of (Array.isArray(doc.directions) ? doc.directions : []).entries()) {
    const at = `directions[${index}]`;
    if (!isRecord(item)) { fail(tr("{0} must be an object", "{0} должен быть объектом", at)); continue; }
    const id = text(item.id);
    const title = text(item.title);
    if (!SLUG.test(id) || !title) { fail(tr("{0}: id (lowercase ASCII letters, numbers, hyphens) and title are required", "{0}: нужны id (строчные латинские буквы, цифры, «-») и title", at)); continue; }
    if (directions.some((direction) => direction.id === id)) { fail(tr("{0}: duplicate id {1}", "{0}: повтор id {1}", at, id)); continue; }
    if (item.goal !== undefined && item.goal !== null && typeof item.goal !== "string") fail(tr("{0}: goal must be a string", "{0}: goal должен быть строкой", at));
    const projects: string[] = [];
    if (item.projects !== undefined && item.projects !== null) {
      if (!Array.isArray(item.projects) || !item.projects.every((project) => typeof project === "string" && project.trim() !== "")) fail(tr("{0}: projects must be a list of bb project IDs", "{0}: projects должен быть списком ID проектов bb", at));
      else for (const project of item.projects as string[]) {
        const other = projectDirection.get(project);
        if (other) { fail(tr("{0}: project {1} already belongs to direction {2}", "{0}: проект {1} уже в направлении {2}", at, project, other)); continue; }
        projectDirection.set(project, id);
        projects.push(project);
      }
    }
    directions.push({ id, title, goal: typeof item.goal === "string" && item.goal.trim() ? item.goal.trim() : null, projects });
  }

  const processes: ProcessDef[] = [];
  if (!Array.isArray(doc.processes)) fail(tr("processes must be a list", "processes должен быть списком"));
  for (const [index, item] of (Array.isArray(doc.processes) ? doc.processes : []).entries()) {
    const at = `processes[${index}]`;
    if (!isRecord(item)) { fail(tr("{0} must be an object", "{0} должен быть объектом", at)); continue; }
    const id = text(item.id);
    const title = text(item.title);
    const items = text(item.items);
    if (!SLUG.test(id) || !title || !items) { fail(tr("{0}: id, title and items are required", "{0}: нужны id, title и items", at)); continue; }
    if (processes.some((process) => process.id === id)) { fail(tr("{0}: duplicate id {1}", "{0}: повтор id {1}", at, id)); continue; }
    const match = ITEMS.exec(items);
    if (!match || match[1].split("/").some((part) => part === "." || part === "..")) { fail(tr("{0}: items must be “directory/*.yaml”, not “{1}”", "{0}: items – «каталог/*.yaml», а не «{1}»", id, items)); continue; }
    const dir = match[1];
    if (processes.some((process) => process.dir === dir)) { fail(tr("{0}: directory {1} is already used by another process", "{0}: каталог {1} уже у другого процесса", id, dir)); continue; }
    const kind: ProcessKind = id === "delegation" || dir === "ledger" ? "delegation" : "generic";
    const statuses = processStatuses(kind);

    let cadence: Cadence | null = null;
    if (item.cadence !== undefined && item.cadence !== null) {
      const raw = item.cadence;
      const due = isRecord(raw) ? weekTime(raw.due) : null;
      const prefer = isRecord(raw) && raw.prefer !== undefined ? weekTime(raw.prefer) : null;
      if (!isRecord(raw) || raw.every !== "week" || !due) fail(tr("{0}: cadence must look like {every: week, due: \"<mon…sun> HH:MM\"}", "{0}: cadence – {every: week, due: \"<mon…sun> ЧЧ:ММ\"}", id));
      else if (raw.prefer !== undefined && !prefer) fail(tr("{0}: cadence.prefer must look like \"<mon…sun> HH:MM\"", "{0}: cadence.prefer – \"<mon…sun> ЧЧ:ММ\"", id));
      else cadence = { every: "week", due, prefer };
    }

    const norms: Norm[] = [];
    if (item.norms !== undefined && item.norms !== null && !Array.isArray(item.norms)) fail(tr("{0}: norms must be a list", "{0}: norms должен быть списком", id));
    for (const [normIndex, rawNorm] of (Array.isArray(item.norms) ? item.norms : []).entries()) {
      const nat = `${id}: norms[${normIndex}]`;
      if (!isRecord(rawNorm)) { errors.push(tr("{0}: {1} must be an object", "{0}: {1} должен быть объектом", where, nat)); continue; }
      const unknown = Object.keys(rawNorm).filter((key) => !NORM_KEYS.has(key));
      if (unknown.length) { fail(tr("{0}: unknown field {1}", "{0}: неизвестное поле {1}", nat, unknown.join(", "))); continue; }
      const label = text(rawNorm.label);
      if (!label) { fail(tr("{0}: label is required", "{0}: нужен label", nat)); continue; }
      const rules = NORM_RULES.filter((rule) => rawNorm[rule] !== undefined);
      if (rules.length !== 1) { fail(tr("{0}: choose exactly one rule from {1}", "{0}: нужно ровно одно правило из {1}", nat, NORM_RULES.join(", "))); continue; }
      const rule = rules[0];
      let normStatuses: string[] | null = null;
      if (rawNorm.status !== undefined) {
        const list = Array.isArray(rawNorm.status) ? rawNorm.status : [rawNorm.status];
        const bad = list.filter((status) => typeof status !== "string" || !statuses.includes(status));
        if (bad.length || !list.length) { fail(tr("{0}: status must be one of {1}, not {2}", "{0}: status – статусы процесса ({1}), а не {2}", nat, statuses.join(", "), bad.map(String).join(", ") || tr("empty", "пусто"))); continue; }
        normStatuses = list as string[];
      }
      if (rule === "max_hours" || rule === "stale_hours") {
        const hours = rawNorm[rule];
        if (typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0) { fail(tr("{0}: {1} must be a positive number of hours", "{0}: {1} – положительное число часов", nat, rule)); continue; }
        if (!normStatuses) { fail(tr("{0}: {1} requires status", "{0}: {1} требует status", nat, rule)); continue; }
        norms.push({ kind: rule, hours, statuses: normStatuses, label });
      } else if (rule === "due") {
        if (rawNorm.due !== true) { fail(`${nat}: due – true`); continue; }
        norms.push({ kind: "due", statuses: normStatuses, label });
      } else {
        if (rawNorm.missing_period !== true) { fail(`${nat}: missing_period – true`); continue; }
        if (!cadence) { fail(tr("{0}: missing_period requires cadence", "{0}: missing_period без cadence", nat)); continue; }
        if (normStatuses) { fail(tr("{0}: missing_period does not accept status", "{0}: missing_period не принимает status", nat)); continue; }
        norms.push({ kind: "missing_period", label });
      }
    }
    processes.push({ id, title, items, dir, kind, norms, cadence });
  }
  return { config: { timezone, directions, processes }, errors };
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function zoneParts(zone: string, at: number): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  let format = formatters.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(zone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(new Date(at)).filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute, second: parts.second };
}

function zoneOffset(zone: string, at: number): number {
  const p = zoneParts(zone, at);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}

export function zonedTime(zone: string, year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = guess - zoneOffset(zone, guess);
  const offset = zoneOffset(zone, first);
  return guess - offset;
}
const realDate = (year: number, month: number, day: number) => {
  const back = new Date(Date.UTC(year, month - 1, day));
  return back.getUTCFullYear() === year && back.getUTCMonth() === month - 1 && back.getUTCDate() === day;
};
const TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/;

export function parseTime(value: unknown, zone: string, endOfDay = false): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  const match = typeof value === "string" ? TIME.exec(value.trim()) : null;
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (!realDate(year, month, day)) return null;
  if (match[4] === undefined) return endOfDay ? zonedTime(zone, year, month, day, 23, 59, 59) + 999 : zonedTime(zone, year, month, day);
  const [hour, minute, second] = [Number(match[4]), Number(match[5]), Number(match[6] ?? 0)];
  if (hour > 23 || minute > 59 || second > 59) return null;
  const ms = Number((match[7] ?? "0").padEnd(3, "0"));
  if (!match[8]) return zonedTime(zone, year, month, day, hour, minute, second) + ms;
  const offset = match[8] === "Z" ? 0 : (match[8][0] === "-" ? -1 : 1) * (Number(match[8].slice(1, 3)) * 60 + Number(match[8].slice(-2))) * 60_000;
  return Date.UTC(year, month - 1, day, hour, minute, second, ms) - offset;
}

const PERIOD = /^(\d{4})-W(\d{2})$/;

function isoWeekMonday(year: number, week: number): number {
  const jan4 = Date.UTC(year, 0, 4);
  return jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS + (week - 1) * WEEK_MS;
}

export function isoWeek(year: number, month: number, day: number): string {
  const date = Date.UTC(year, month - 1, day);
  const thursday = date + (3 - ((new Date(date).getUTCDay() + 6) % 7)) * DAY_MS;
  const weekYear = new Date(thursday).getUTCFullYear();
  const week = 1 + Math.floor((thursday - Date.UTC(weekYear, 0, 1)) / WEEK_MS);
  return `${weekYear}-W${String(week).padStart(2, "0")}`;
}
export function validPeriod(period: string): boolean {
  const match = PERIOD.exec(period);
  if (!match) return false;
  const [year, week] = [Number(match[1]), Number(match[2])];
  if (week < 1) return false;
  const monday = new Date(isoWeekMonday(year, week));
  return isoWeek(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate()) === period;
}

export function periodAt(zone: string, at: number): string {
  const p = zoneParts(zone, at);
  return isoWeek(p.year, p.month, p.day);
}

export function shiftPeriod(period: string, shift: number): string {
  const match = PERIOD.exec(period)!;
  const monday = new Date(isoWeekMonday(Number(match[1]), Number(match[2])) + shift * WEEK_MS);
  return isoWeek(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate());
}

export function periodTime(zone: string, period: string, time: WeekTime): number {
  const match = PERIOD.exec(period)!;
  const day = new Date(isoWeekMonday(Number(match[1]), Number(match[2])) + time.day * DAY_MS);
  return zonedTime(zone, day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), time.hour, time.minute);
}

export type HistoryEntry = { at: number; status: string };
export type ProcessItem = {
  processId: string;
  id: string;
  title: string;
  path: string;
  status: string;
  column: ColumnId;
  direction: string | null;
  project: string | null;
  thread: string | null;
  file: string | null;
  createdAt: number;
  due: number | null;
  period: string | null;

  statusSince: number;

  lastAt: number;

  closedAt: number | null;
  history: HistoryEntry[];
};
export type ProcessBoard = { config: ProcessConfig | null; items: ProcessItem[]; errors: string[] };

const fileId = (filePath: string) => filePath.slice(filePath.lastIndexOf("/") + 1).replace(/\.yaml$/, "");
const dirOf = (filePath: string) => filePath.includes("/") ? filePath.slice(0, filePath.lastIndexOf("/")) : "";

function readItem(file: SourceFile, process: ProcessDef, config: ProcessConfig, errors: string[]): ProcessItem | null {
  const fail = (message: string) => errors.push(`${file.path}: ${message}`);
  const parsed = parseYaml(file.content);
  if ("error" in parsed) { fail(parsed.error); return null; }
  const doc = parsed.value;
  if (!isRecord(doc)) { fail(tr("expected a YAML object", "корень YAML должен быть объектом")); return null; }
  const zone = config.timezone;
  const id = text(doc.id);
  if (id !== fileId(file.path)) fail(tr("id {0} does not match the filename", "id {0} не совпадает с именем файла", id || tr("(empty)", "(пусто)")));
  const title = text(doc.title);
  if (!title) fail(tr("missing title", "нет title"));
  const status = text(doc.status);
  const column = columnOf(process.kind, status);
  if (!column) { fail(tr("unknown status {0}; allowed statuses: {1}", "неизвестный статус {0}; статусы процесса: {1}", status || tr("(empty)", "(пусто)"), processStatuses(process.kind).join(", "))); return null; }

  const history: HistoryEntry[] = [];
  if (doc.history !== undefined && !Array.isArray(doc.history)) fail(tr("history must be a list", "history должен быть списком"));
  for (const [index, entry] of (Array.isArray(doc.history) ? doc.history : []).entries()) {
    const at = isRecord(entry) ? parseTime(entry.at, zone) : null;
    const entryStatus = isRecord(entry) ? text(entry.status) : "";
    if (at === null || !columnOf(process.kind, entryStatus)) { fail(tr("history[{0}]: at (ISO date) and process status are required", "history[{0}]: нужны at (дата ISO) и статус процесса", index)); continue; }
    history.push({ at, status: entryStatus });
  }
  history.sort((a, b) => a.at - b.at);

  const createdField = doc.created_at !== undefined ? "created_at" : process.kind === "delegation" && doc.asked_at !== undefined ? "asked_at" : "created_at";
  let createdAt = parseTime(doc[createdField], zone);
  if (createdAt === null) {
    fail(tr("{0} must be an ISO date", "{0} должен быть датой ISO", createdField));
    createdAt = history[0]?.at ?? null;
    if (createdAt === null) return null;
  }
  let due: number | null = null;
  if (doc.due !== undefined && doc.due !== null) {
    due = parseTime(doc.due, zone, true);
    if (due === null) fail(tr("due must be an ISO date", "due должен быть датой ISO"));
  }
  let period: string | null = null;
  if (process.cadence) {
    period = text(doc.period);
    if (!validPeriod(period)) { fail(tr("period must be an ISO week (2026-W43), not “{0}”", "period – неделя ISO (2026-W43), а не «{0}»", period)); period = null; }
  }
  let direction = text(doc.direction) || null;
  if (direction && !config.directions.some((item) => item.id === direction)) { fail(tr("unknown direction {0}", "неизвестное направление {0}", direction)); direction = null; }
  const links = isRecord(doc.links) ? doc.links : {};
  const project = text(links.project) || text(doc.project) || null;
  direction ??= project ? config.directions.find((item) => item.projects.includes(project))?.id ?? null : null;

  if (history.length && history[history.length - 1].status !== status) fail(tr("status {0} does not match the last history entry ({1})", "status {0} не совпадает с последней записью history ({1})", status, history[history.length - 1].status));
  let runStart = history.length;
  while (runStart > 0 && history[runStart - 1].status === status) runStart -= 1;
  const statusSince = runStart < history.length ? history[runStart].at : history.length ? history[history.length - 1].at : createdAt;
  const lastAt = history.length ? Math.max(history[history.length - 1].at, createdAt) : createdAt;
  return {
    processId: process.id, id: id || fileId(file.path), title: title || id || fileId(file.path), path: file.path, status, column,
    direction, project, thread: text(links.thread) || text(doc.thread) || null, file: text(links.file) || null,
    createdAt, due, period, statusSince, lastAt, closedAt: column === "closed" ? statusSince : null, history,
  };
}

export function buildProcessBoard(configContent: string, itemFiles: SourceFile[]): ProcessBoard {
  const { config, errors } = parseProcessConfig(configContent);
  if (!config) return { config: null, items: [], errors };
  const byDir = new Map(config.processes.map((process) => [process.dir, process]));
  const items: ProcessItem[] = [];
  for (const file of [...itemFiles].sort((a, b) => a.path.localeCompare(b.path))) {
    const process = file.path.endsWith(".yaml") ? byDir.get(dirOf(file.path)) : undefined;
    if (!process) continue;
    const item = readItem(file, process, config, errors);
    if (item) items.push(item);
  }
  return { config, items, errors };
}

export type NormState = "ok" | "soon" | "breached";
export type NormCheck = { state: NormState; label: string; deadline: number };
const SEVERITY: Record<NormState, number> = { ok: 0, soon: 1, breached: 2 };

const SOON_SHARE = 0.75;
const SOON_DUE_MS = DAY_MS;

function judge(now: number, deadline: number, soonAt: number, label: string): NormCheck {
  return { state: now > deadline ? "breached" : now >= soonAt ? "soon" : "ok", label, deadline };
}
function worst(checks: NormCheck[]): NormCheck | null {
  return checks.reduce<NormCheck | null>((best, check) => !best || SEVERITY[check.state] > SEVERITY[best.state]
    || (SEVERITY[check.state] === SEVERITY[best.state] && check.deadline < best.deadline) ? check : best, null);
}
function cadenceCheck(process: ProcessDef, zone: string, period: string, now: number, label: string): NormCheck {
  const cadence = process.cadence!;
  const deadline = periodTime(zone, period, cadence.due);
  return judge(now, deadline, cadence.prefer ? periodTime(zone, period, cadence.prefer) : deadline - SOON_DUE_MS, label);
}

export function itemNorm(item: ProcessItem, process: ProcessDef, zone: string, now: number): NormCheck | null {
  if (item.column === "closed") return null;
  const checks: NormCheck[] = [];
  for (const norm of process.norms) {
    if (norm.kind === "max_hours" || norm.kind === "stale_hours") {
      if (!norm.statuses.includes(item.status)) continue;
      const from = norm.kind === "max_hours" ? item.statusSince : item.lastAt;
      checks.push(judge(now, from + norm.hours * HOUR_MS, from + norm.hours * HOUR_MS * SOON_SHARE, norm.label));
    } else if (norm.kind === "due") {
      if (item.due === null || (norm.statuses && !norm.statuses.includes(item.status))) continue;
      checks.push(judge(now, item.due, item.due - SOON_DUE_MS, norm.label));
    } else if (item.period) {
      checks.push(cadenceCheck(process, zone, item.period, now, norm.label));
    }
  }
  return worst(checks);
}

export type MissingPeriod = { processId: string; period: string; norm: NormCheck };
export function missingPeriods(board: ProcessBoard, now: number): MissingPeriod[] {
  if (!board.config) return [];
  const zone = board.config.timezone;
  const out: MissingPeriod[] = [];
  for (const process of board.config.processes) {
    const norm = process.norms.find((item) => item.kind === "missing_period");
    if (!process.cadence || !norm) continue;
    const period = periodAt(zone, now);
    if (board.items.some((item) => item.processId === process.id && item.period === period)) continue;
    out.push({ processId: process.id, period, norm: cadenceCheck(process, zone, period, now, norm.label) });
  }
  return out;
}

const trackedBy = (board: ProcessBoard, processId: string, period: string) =>
  board.items.some((item) => item.processId === processId && item.period !== null && item.period <= period);

const iso = (at: number | null) => at === null ? null : new Date(at).toISOString();
const hours = (ms: number) => Math.max(0, Math.round(ms / HOUR_MS * 10) / 10);
export type NormView = { state: NormState; label: string; deadline: string };
const normView = (check: NormCheck | null): NormView | null => check ? { state: check.state, label: check.label, deadline: iso(check.deadline)! } : null;
const processById = (board: ProcessBoard, id: string) => board.config!.processes.find((process) => process.id === id)!;
const NO_DIRECTION = tr("Unassigned", "Без направления");
function directionTitle(board: ProcessBoard, id: string | null): string {
  return board.config?.directions.find((item) => item.id === id)?.title ?? NO_DIRECTION;
}

export type FlowCard = {
  key: string; processId: string; processTitle: string; id: string; title: string; path: string | null;
  column: ColumnId; direction: string | null; status: string;
  createdAt: string | null; ageHours: number | null; statusHours: number | null; closedAt: string | null;
  due: string | null; period: string | null; norm: NormView | null;
  links: { thread: string | null; project: string | null; file: string | null };

  missing: boolean;
};
export type FlowView = {
  generatedAt: string; timezone: string;
  columns: { id: ColumnId; title: string; count: number }[];
  lanes: { id: string | null; title: string; count: number }[];
  processes: { id: string; title: string; open: number }[];
  cards: FlowCard[];
  totals: { open: number; waitingOwner: number; breached: number; soon: number; closed: number };
  errors: string[];
};

export function flowView(board: ProcessBoard, now: number): FlowView {
  const zone = board.config?.timezone ?? "UTC";
  const cards: FlowCard[] = [];
  for (const item of board.items) {
    if (item.column === "closed" && (item.closedAt ?? 0) < now - WEEK_MS) continue;
    const process = processById(board, item.processId);
    cards.push({
      key: `${item.processId}/${item.id}`, processId: item.processId, processTitle: process.title, id: item.id, title: item.title, path: item.path,
      column: item.column, direction: item.direction, status: item.status,
      createdAt: iso(item.createdAt), ageHours: hours(now - item.createdAt), statusHours: hours(now - item.statusSince), closedAt: iso(item.closedAt),
      due: iso(item.due), period: item.period, norm: normView(itemNorm(item, process, zone, now)),
      links: { thread: item.thread, project: item.project, file: item.file }, missing: false,
    });
  }
  for (const gap of missingPeriods(board, now)) {
    const process = processById(board, gap.processId);
    cards.push({
      key: `${gap.processId}/${gap.period}`, processId: gap.processId, processTitle: process.title, id: gap.period, title: tr("No entry for {0}", "Нет записи за {0}", gap.period),
      path: null, column: "new", direction: board.items.filter((item) => item.processId === gap.processId).at(-1)?.direction ?? null, status: "missing", createdAt: null, ageHours: null, statusHours: null, closedAt: null,
      due: iso(gap.norm.deadline), period: gap.period, norm: normView(gap.norm), links: { thread: null, project: null, file: null }, missing: true,
    });
  }

  const severity = (card: FlowCard) => card.norm ? SEVERITY[card.norm.state] : -1;
  const deadline = (card: FlowCard) => card.norm && card.norm.state !== "ok" ? card.norm.deadline : "";
  cards.sort((a, b) => a.column === "closed" && b.column === "closed"
    ? (b.closedAt ?? "").localeCompare(a.closedAt ?? "")
    : severity(b) - severity(a) || deadline(a).localeCompare(deadline(b)) || (b.ageHours ?? 0) - (a.ageHours ?? 0) || a.key.localeCompare(b.key));
  const open = cards.filter((card) => card.column !== "closed");
  const laneIds: (string | null)[] = [...(board.config?.directions.map((item) => item.id) ?? []), null];
  return {
    generatedAt: iso(now)!, timezone: zone,
    columns: FLOW_COLUMNS.map((column) => ({ ...column, count: cards.filter((card) => card.column === column.id).length })),
    lanes: laneIds.map((id) => ({ id, title: directionTitle(board, id), count: cards.filter((card) => card.direction === id).length })),
    processes: (board.config?.processes ?? []).map((process) => ({ id: process.id, title: process.title, open: open.filter((card) => card.processId === process.id).length })),
    cards,
    totals: {
      open: open.length, waitingOwner: open.filter((card) => card.column === "waiting_owner").length,
      breached: open.filter((card) => card.norm?.state === "breached").length, soon: open.filter((card) => card.norm?.state === "soon").length,
      closed: cards.length - open.length,
    },
    errors: board.errors,
  };
}

export type WeekViolation = {
  processId: string; processTitle: string; itemId: string | null; title: string; label: string; direction: string | null;

  at: string;

  resolved: boolean;
};
export type WeekRecurring = {
  processId: string; processTitle: string; period: string; due: string;
  state: "done" | "late" | "open" | "missing" | "overdue";
  itemId: string | null; doneAt: string | null;
};
export type WeekView = {
  generatedAt: string; timezone: string; from: string; to: string; period: string;
  closed: { total: number; byProcess: { id: string; title: string; count: number }[]; byDirection: { id: string | null; title: string; count: number }[] };
  violations: WeekViolation[];
  recurring: WeekRecurring[];
  directions: { id: string | null; title: string; goal: string | null; closed: number; open: number; items: { processId: string; id: string; title: string }[] }[];
  errors: string[];
};

function runs(item: ProcessItem, now: number, merge: boolean): { status: string; start: number; end: number }[] {
  const entries = item.history.length ? item.history : [{ at: item.createdAt, status: item.status }];
  const out: { status: string; start: number; end: number }[] = [];
  for (const [index, entry] of entries.entries()) {
    const end = entries[index + 1]?.at ?? (item.column === "closed" ? entry.at : now);
    const last = out[out.length - 1];
    if (merge && last && last.status === entry.status) last.end = end;
    else out.push({ status: entry.status, start: entry.at, end });
  }
  return out;
}
function statusAt(item: ProcessItem, at: number): string | null {
  let status: string | null = null;
  for (const entry of item.history) if (entry.at <= at) status = entry.status;
  return status ?? (at >= item.createdAt ? item.history[0]?.status ?? item.status : null);
}

export function weekView(board: ProcessBoard, now: number): WeekView {
  const zone = board.config?.timezone ?? "UTC";
  const from = now - WEEK_MS;
  const period = periodAt(zone, now);
  const config = board.config;
  const closedItems = board.items.filter((item) => item.closedAt !== null && item.closedAt >= from && item.closedAt <= now && item.status !== "cancelled");
  const violations: WeekViolation[] = [];
  const overlaps = (breachAt: number, end: number) => breachAt <= now && end >= from;
  for (const item of board.items) {
    const process = processById(board, item.processId);
    const add = (label: string, breachAt: number, end: number) => violations.push({
      processId: process.id, processTitle: process.title, itemId: item.id, title: item.title, label, direction: item.direction,
      at: iso(breachAt)!, resolved: end < now || item.column === "closed",
    });
    for (const norm of process.norms) {
      if (norm.kind === "max_hours" || norm.kind === "stale_hours") {
        for (const run of runs(item, now, norm.kind === "max_hours")) {
          if (!norm.statuses.includes(run.status)) continue;
          const breachAt = run.start + norm.hours * HOUR_MS;
          if (run.end > breachAt && overlaps(breachAt, run.end)) add(norm.label, breachAt, run.end);
        }
      } else if (norm.kind === "due" && item.due !== null) {
        const end = item.closedAt ?? now;
        if (norm.statuses && !norm.statuses.includes(statusAt(item, item.due) ?? "")) continue;
        if (end > item.due && overlaps(item.due, end)) add(norm.label, item.due, end);
      }
    }
  }
  const recurring: WeekRecurring[] = [];
  for (const process of config?.processes ?? []) {
    if (!process.cadence) continue;
    const norm = process.norms.find((item) => item.kind === "missing_period");
    for (const each of [shiftPeriod(period, -1), period]) {
      const deadline = periodTime(zone, each, process.cadence.due);
      if (each !== period && (deadline < from || !trackedBy(board, process.id, each))) continue;
      const item = board.items.find((candidate) => candidate.processId === process.id && candidate.period === each);
      const doneAt = item?.history.find((entry) => entry.status === DONE)?.at ?? (item?.status === DONE ? item.closedAt : null) ?? null;
      const state: WeekRecurring["state"] = doneAt !== null ? (doneAt <= deadline ? "done" : "late")
        : deadline < now ? "overdue" : item ? "open" : "missing";
      recurring.push({ processId: process.id, processTitle: process.title, period: each, due: iso(deadline)!, state, itemId: item?.id ?? null, doneAt: iso(doneAt) });
      if (norm && deadline <= now && deadline >= from && (doneAt === null || doneAt > deadline))
        violations.push({ processId: process.id, processTitle: process.title, itemId: item?.id ?? null, title: item?.title ?? tr("No entry for {0}", "Нет записи за {0}", each),
          label: norm.label, direction: item?.direction ?? null, at: iso(deadline)!, resolved: doneAt !== null });
    }
  }
  violations.sort((a, b) => b.at.localeCompare(a.at));
  const directionIds: (string | null)[] = [...(config?.directions.map((item) => item.id) ?? []), null];
  return {
    generatedAt: iso(now)!, timezone: zone, from: iso(from)!, to: iso(now)!, period,
    closed: {
      total: closedItems.length,
      byProcess: (config?.processes ?? []).map((process) => ({ id: process.id, title: process.title, count: closedItems.filter((item) => item.processId === process.id).length })),
      byDirection: directionIds.map((id) => ({ id, title: directionTitle(board, id), count: closedItems.filter((item) => item.direction === id).length })),
    },
    violations,
    recurring,
    directions: directionIds.map((id) => ({
      id, title: directionTitle(board, id), goal: config?.directions.find((item) => item.id === id)?.goal ?? null,
      closed: closedItems.filter((item) => item.direction === id).length,
      open: board.items.filter((item) => item.direction === id && item.column !== "closed").length,
      items: closedItems.filter((item) => item.direction === id).sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
        .map((item) => ({ processId: item.processId, id: item.id, title: item.title })),
    })),
    errors: board.errors,
  };
}

export { attentionWave };

export type PortfolioPlanState = "plan" | "process" | "none" | "error";
export type PortfolioProjectInput = {
  id: string; name: string; state: PortfolioPlanState;
  plan: PlanProjection | null;

  reason: string | null;
  lastActivity: { at: number; threadId: string; title: string } | null;
};
export type PortfolioOrder = { id: string; title: string; status: string; column: ColumnId; ageHours: number; norm: NormView | null; thread: string | null };
export type PortfolioRow = {
  projectId: string; name: string; direction: string | null; state: PortfolioPlanState; reason: string | null;
  wave: { id: string; summary: string; status: string; humanBlocked: number; done: number; total: number; lateDays: number; dueDate: string | null } | null;
  release: { id: string; status: string; doneEpics: number; totalEpics: number } | null;
  openWaves: number; blocked: number; humanBlocked: number; lateDays: number; planErrors: number;
  lastActivity: { at: string; threadId: string; title: string } | null;
  orders: { open: number; waitingOwner: number; breached: number; items: PortfolioOrder[] };

  flow: { open: number; waitingOwner: number; breached: number } | null;
};
export type PortfolioView = {
  generatedAt: string; timezone: string;
  groups: { id: string | null; title: string; goal: string | null; rows: PortfolioRow[] }[];
  uncontrolled: PortfolioRow[];

  unknownProjects: { id: string; direction: string }[];

  orphanOrders: (PortfolioOrder & { project: string })[];
  totals: { projects: number; controlled: number; uncontrolled: number; blocked: number; humanBlocked: number; late: number; openOrders: number; ordersWaiting: number; ordersBreached: number };
  errors: string[];
};

const closedWave = (wave: PlanWave) => wave.status === "закрыта";

export function portfolioView(board: ProcessBoard, projects: PortfolioProjectInput[], now: number, sourceProjectId: string | null = null): PortfolioView {
  const zone = board.config?.timezone ?? "UTC";
  const directions = board.config?.directions ?? [];
  const directionOf = (projectId: string) => directions.find((item) => item.projects.includes(projectId))?.id ?? null;
  const known = new Set(projects.map((project) => project.id));
  const orders = board.items.filter((item) => processById(board, item.processId).kind === "delegation" && item.column !== "closed")
    .map((item) => ({ item, view: {
      id: item.id, title: item.title, status: item.status, column: item.column, ageHours: hours(now - item.createdAt),
      norm: normView(itemNorm(item, processById(board, item.processId), zone, now)), thread: item.thread,
    } satisfies PortfolioOrder }));
  const flow = flowView(board, now);

  const rows = projects.map((project): PortfolioRow => {
    const plan = project.plan;
    const open = plan?.waves.filter((wave) => !closedWave(wave)) ?? [];
    const current = plan ? attentionWave(plan) ?? open[0] : undefined;
    const release = plan?.releases.find((item) => item.status === "в работе") ?? (current ? plan?.releases.find((item) => item.id === current.release) : undefined);
    const own = orders.filter((order) => order.item.project === project.id).map((order) => order.view);
    return {
      projectId: project.id, name: project.name, direction: directionOf(project.id), state: project.state, reason: project.reason,
      wave: current ? { id: current.id, summary: current.summary, status: current.status, humanBlocked: current.humanBlocked, done: current.done, total: current.total,
        lateDays: current.lateDays ?? 0, dueDate: current.dueDate ?? null } : null,
      release: release ? { id: release.id, status: release.status, doneEpics: release.doneEpics, totalEpics: release.totalEpics } : null,
      openWaves: open.length,
      blocked: open.reduce((sum, wave) => sum + wave.blocked, 0),
      humanBlocked: open.reduce((sum, wave) => sum + wave.humanBlocked, 0),
      lateDays: open.reduce((max, wave) => Math.max(max, wave.lateDays ?? 0), 0),
      planErrors: plan?.errors.length ?? 0,
      lastActivity: project.lastActivity ? { ...project.lastActivity, at: iso(project.lastActivity.at)! } : null,
      orders: { open: own.length, waitingOwner: own.filter((order) => order.column === "waiting_owner").length,
        breached: own.filter((order) => order.norm?.state === "breached").length, items: own },
      flow: project.id === sourceProjectId ? { open: flow.totals.open, waitingOwner: flow.totals.waitingOwner, breached: flow.totals.breached } : null,
    };
  });
  const controlled = rows.filter((row) => row.state !== "none");
  const byActivity = (a: PortfolioRow, b: PortfolioRow) => (b.lastActivity?.at ?? "").localeCompare(a.lastActivity?.at ?? "") || a.name.localeCompare(b.name);
  const groups = [
    ...directions.map((direction) => ({
      id: direction.id as string | null, title: direction.title, goal: direction.goal,
      rows: direction.projects.map((id) => controlled.find((row) => row.projectId === id)).filter((row): row is PortfolioRow => row !== undefined),
    })),
    { id: null, title: NO_DIRECTION, goal: null, rows: controlled.filter((row) => row.direction === null).sort((a, b) => a.name.localeCompare(b.name)) },
  ].filter((group) => group.rows.length > 0);
  const uncontrolled = rows.filter((row) => row.state === "none").sort(byActivity);
  return {
    generatedAt: iso(now)!, timezone: zone,
    groups,
    uncontrolled,
    unknownProjects: directions.flatMap((direction) => direction.projects.filter((id) => !known.has(id)).map((id) => ({ id, direction: direction.id }))),
    orphanOrders: orders.filter((order) => !order.item.project || !known.has(order.item.project)).map((order) => ({ ...order.view, project: order.item.project ?? "" })),
    totals: {
      projects: rows.length, controlled: controlled.length, uncontrolled: uncontrolled.length,
      blocked: rows.reduce((sum, row) => sum + row.blocked, 0), humanBlocked: rows.reduce((sum, row) => sum + row.humanBlocked, 0),
      late: rows.filter((row) => row.lateDays > 0).length,
      openOrders: orders.length, ordersWaiting: orders.filter((order) => order.view.column === "waiting_owner").length,
      ordersBreached: orders.filter((order) => order.view.norm?.state === "breached").length,
    },
    errors: board.errors,
  };
}
