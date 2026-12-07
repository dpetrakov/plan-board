import { tr, displayProjectionStatus } from "./i18n.ts";
import { projectOptions } from "./project-search";
import path from "node:path";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { buildPlan, type PlanProjection, type SourceFile } from "./model";
import { planFilePath } from "./lib/plan-files";
import { classifyReadFailure, locatePlanObject, type PlanLocation, type PlanRef } from "./lib/plan-locate";
import { parsePlanScope, planCandidates, primarySource, readStoredSource, rootCandidates, sortSources, sourceKey, type SourceView, type StoredRoot } from "./plan-sources";
import { buildProcessBoard, flowView, isProcessBoardFile, parseProcessConfig, portfolioView, PROCESSES_FILE, weekView,
  type FlowView, type PortfolioProjectInput, type PortfolioView, type ProcessBoard, type WeekView } from "./process-model";
import { flowText, portfolioText, weekText } from "./lib/process-text";

const taskSchema = z.object({ id: z.string(), title: z.string(), status: z.string(), blockedReason: z.string(), line: z.number() });
const epicSchema = z.object({
  id: z.string(), summary: z.string(), status: z.string(), displayStatus: z.string(), stream: z.string(), wave: z.string(),
  archived: z.boolean(), path: z.string(), line: z.number(), blockedReason: z.string(),
  dependsOn: z.array(z.string()), tasks: z.array(taskSchema),
});
const waveSchema = z.object({
  id: z.string(), summary: z.string(), release: z.string(), status: z.string(), path: z.string(),
  dependsOn: z.array(z.string()), waitingFor: z.array(z.string()), cutoff: z.record(z.string(), z.string()),
  demo: z.string(), done: z.number(), total: z.number(), archived: z.number(),
  inProgress: z.number(), blocked: z.number(), humanBlocked: z.number(), actionable: z.number(),
  targetWeek: z.number().nullable(), appetiteDays: z.number().nullable(), cutFirst: z.array(z.string()),
  dueDate: z.string().nullable(), lateDays: z.number(), epics: z.array(epicSchema),
});
const projectionSchema = z.object({
  releases: z.array(z.object({ id: z.string(), startDate: z.string().nullable(), status: z.string(), waves: z.number(), doneEpics: z.number(), totalEpics: z.number() })),
  waves: z.array(waveSchema), errors: z.array(z.string()),
});
const planKindSchema = z.enum(["wave", "epic", "task"]);
const planRefSchema = z.object({ kind: planKindSchema.optional(), id: z.string().min(1).max(200) });
const planLocationSchema = z.object({ kind: planKindSchema, id: z.string(), path: z.string(), line: z.number(), title: z.string(), archived: z.boolean() });
const sessionSchema = z.object({
  id: z.string(), title: z.string(), providerId: z.string(),
  provider: z.object({ id: z.string(), logoUrl: z.string().nullable(), icon: z.object({ glyph: z.string() }).nullable(),
    strings: z.object({ iconTint: z.object({ light: z.string(), dark: z.string() }).nullable() }) }),
  status: z.string(), runtimeStatus: z.string(),
  hasPendingInteraction: z.boolean(), queuedWork: z.string(), archived: z.boolean(), updatedAt: z.number(),
});

export const rpcContract = defineRpcContract({
  projects_list: {
    input: z.null(),
    output: z.object({ projects: z.array(z.object({ id: z.string(), name: z.string(), path: z.string().nullable(), remote: z.string().nullable(), search: z.array(z.string()).optional() })) }),
  },
  plan_get: {

    input: z.object({ projectId: z.string().min(1), fresh: z.boolean().optional() }),

    output: z.object({ projectId: z.string(), projectName: z.string(), rootPath: z.string(), hostId: z.string(), processes: z.boolean(), plan: projectionSchema }),
  },
  plan_set_root: {
    input: z.object({ projectId: z.string().min(1), rootPath: z.string().min(1) }),
    output: z.object({ rootPath: z.string() }),
  },
  plan_clear_root: {
    input: z.object({ projectId: z.string().min(1) }),
    output: z.object({ cleared: z.boolean() }),
  },

  plan_sources: {
    input: z.object({ projectId: z.string().min(1) }),
    output: z.object({ sources: z.array(z.object({
      hostId: z.string(), hostName: z.string(), path: z.string(), isDefault: z.boolean(), connected: z.boolean(),
      planRoot: z.string().nullable(), problem: z.enum(["offline", "no-plan", "error"]).nullable(), detail: z.string().nullable(), active: z.boolean(),
    })), chosen: z.boolean() }),
  },

  plan_set_source: {
    input: z.object({ projectId: z.string().min(1), hostId: z.string().min(1).nullable(), path: z.string().optional() }),
    output: z.object({ hostId: z.string().nullable(), rootPath: z.string().nullable() }),
  },
  plan_read_file: {
    input: z.object({ projectId: z.string().min(1), path: z.string().min(1) }),
    /** EP-035-T03: a file that is not there is an answer (`missing`), not an error — the tab looks the object up. */
    output: z.discriminatedUnion("status", [
      z.object({ status: z.literal("ok"), path: z.string(), absolutePath: z.string(), hostId: z.string(), content: z.string() }),
      z.object({ status: z.literal("missing"), path: z.string() }),
    ]),
  },
  plan_locate: {
    /** Where a wave, epic or task is now, by id (archive included); `missingPath` — the path the tab just failed to read. */
    input: z.object({ projectId: z.string().min(1), ref: planRefSchema, missingPath: z.string().optional() }),
    output: z.object({ location: planLocationSchema.nullable() }),
  },

  process_portfolio: {
    input: z.object({ projectId: z.string().min(1), fresh: z.boolean().optional() }),
    output: z.object({ projectId: z.string(), projectName: z.string(), rootPath: z.string(), hostId: z.string(), portfolio: z.custom<PortfolioView>() }),
  },
  process_flow: {
    input: z.object({ projectId: z.string().min(1), fresh: z.boolean().optional() }),
    output: z.object({ projectId: z.string(), projectName: z.string(), rootPath: z.string(), hostId: z.string(), flow: z.custom<FlowView>() }),
  },
  process_week: {
    input: z.object({ projectId: z.string().min(1), fresh: z.boolean().optional() }),
    output: z.object({ projectId: z.string(), projectName: z.string(), rootPath: z.string(), hostId: z.string(), week: z.custom<WeekView>() }),
  },
  wave_sessions_list: {
    input: z.object({ projectId: z.string().min(1), waveId: z.string().min(1) }),
    output: z.object({ sessions: z.array(sessionSchema) }),
  },
  wave_sessions_overview: {
    input: z.object({ projectId: z.string().min(1), waveIds: z.array(z.string().min(1)).max(200) }),
    output: z.object({ waves: z.array(z.object({ waveId: z.string(), sessions: z.array(sessionSchema) })) }),
  },
  wave_session_attach: {
    input: z.object({ projectId: z.string().min(1), waveId: z.string().min(1), threadId: z.string().min(1) }),
    output: z.object({ attached: z.boolean() }),
  },
  wave_session_detach: {
    input: z.object({ projectId: z.string().min(1), waveId: z.string().min(1), threadId: z.string().min(1) }),
    output: z.object({ detached: z.boolean() }),
  },
});

type Project = Awaited<ReturnType<BbPluginApi["sdk"]["projects"]["list"]>>[number];
type AgentProvider = Awaited<ReturnType<BbPluginApi["sdk"]["providers"]["list"]>>[number];
type PlanResult = { projectId: string; projectName: string; rootPath: string; hostId: string; processes: boolean; plan: PlanProjection };

type FoundRoot = { hostId: string; rootPath: string; processes: boolean };
type BoardResult = { projectId: string; projectName: string; rootPath: string; hostId: string; board: ProcessBoard };

class PlanNotFoundError extends Error {}
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(tr("host did not respond within {0} s", "машина не ответила за {0} с", Math.round(ms / 1000)))), ms); })])
    .finally(() => clearTimeout(timer));
}

async function mapPool<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (let index = next++; index < items.length; index = next++) out[index] = await run(items[index]);
  }));
  return out;
}
const configKey = (projectId: string) => `root:${projectId}`;
const sessionKey = (projectId: string, waveId: string) => `sessions:${JSON.stringify([projectId, waveId])}`;

export default async function plugin(bb: BbPluginApi) {
  // W-06b: every RPC of the board looked the project up in a fresh projects.list; projects change rarely — 10 s.
  let projectsCache: { at: number; value: Promise<Project[]> } | null = null;
  function projectList(): Promise<Project[]> {
    if (!projectsCache || Date.now() - projectsCache.at > 10_000) {
      const value = bb.sdk.projects.list() as Promise<Project[]>;
      projectsCache = { at: Date.now(), value };
      value.catch(() => { if (projectsCache?.value === value) projectsCache = null; });
    }
    return projectsCache.value;
  }
  async function projectById(projectId: string): Promise<Project> {
    const project = (await projectList()).find((item) => item.id === projectId);
    if (!project) throw new Error(tr("Project {0} not found in bb", "Проект {0} не найден в bb", projectId));
    return project;
  }

  function sourceFor(project: Project) {
    const source = project.sources.find((item) => item.isDefault) ?? project.sources[0];
    if (!source) throw new Error(tr("Project {0} has no local source", "У проекта {0} нет локального источника", project.name));
    return source;
  }

  async function listYaml(hostId: string, rootPath: string, directory: string): Promise<string[]> {
    const target = path.join(rootPath, directory);
    const result = await bb.sdk.files.listPaths({ hostId, path: target, includeFiles: true,
      includeDirectories: false, includeHidden: true, limit: 2000 });
    if (result.truncated) throw new Error(tr("Too many files in {0}: showing a partial plan", "Слишком много файлов в {0}: показан неполный план", directory));
    return result.paths.filter((item) => item.kind === "file" && item.path.endsWith(".yaml"))
      .map((item) => path.isAbsolute(item.path) ? item.path : path.join(target, item.path));
  }

  async function hasProcessBoard(hostId: string, rootPath: string): Promise<boolean> {
    try {
      const file = await bb.sdk.files.read({ hostId, path: path.join(rootPath, PROCESSES_FILE), rootPath });
      return file.contentEncoding === "utf8" && isProcessBoardFile(file.content);
    } catch { return false; }
  }

  /**
   * W-08a: a root has a plan when plan/waves lists at least one YAML file. Some host daemons answer a listing of a
   * missing directory with an empty list instead of an error, so an empty plan/waves of .workbench.local must
   * not shadow the plan in the copy root. An empty but existing plan/waves is used only when no candidate has a plan.
   * W-22: a root with processes.yaml of kind process-board is a plan root too (process mode, waves are optional).
   */
  async function firstPlanRoot(candidates: { hostId: string; rootPath: string }[], timeoutMs?: number): Promise<{ root: FoundRoot | null; detail: string | null }> {
    const limit = <T,>(work: Promise<T>) => timeoutMs ? withTimeout(work, timeoutMs) : work;
    let empty: FoundRoot | null = null;
    let detail: string | null = null;
    for (const candidate of candidates) {
      let files: string[] | null = null;
      try {
        files = await limit(listYaml(candidate.hostId, candidate.rootPath, "plan/waves"));
      } catch (cause) {
        const text = errorText(cause);
        if (/не ответила/.test(text)) { detail = text; continue; }
      }
      const processes = await limit(hasProcessBoard(candidate.hostId, candidate.rootPath)).catch(() => false);
      if (files?.length || processes) return { root: { ...candidate, processes }, detail: null };
      if (files) empty ??= { ...candidate, processes: false };
    }
    return { root: empty, detail };
  }

  // W-06b: the found root of a project (1–2 directory listings per call before); forgotten when the source is set or
  // cleared, and after a minute in case the plan directory moved.
  const rootCache = new Map<string, { at: number; root: FoundRoot }>();
  async function detectRoot(project: Project): Promise<FoundRoot> {
    const cached = rootCache.get(project.id);
    if (cached && Date.now() - cached.at < 60_000) return cached.root;
    const root = await findRoot(project);
    rootCache.set(project.id, { at: Date.now(), root });
    return root;
  }
  async function findRoot(project: Project): Promise<FoundRoot> {
    const sources = project.sources ?? [];
    if (!primarySource(sources)) throw new PlanNotFoundError(tr("Project {0} has no local source", "У проекта {0} нет локального источника", project.name));
    const [override, chosen] = await Promise.all([
      bb.storage.kv.get<StoredRoot>(configKey(project.id)),
      bb.storage.kv.get<unknown>(sourceKey(project.id)).then(readStoredSource),
    ]);
    const { candidates, selected } = planCandidates(sources, override ?? null, chosen);
    // Candidate discovery suppresses missing directories. The final error names the root.
    const found = (await firstPlanRoot(candidates)).root;
    if (found) return found;
    const location = candidates[0]?.rootPath ?? sourceFor(project).path;
    if (selected) throw new PlanNotFoundError(tr("No plan found in {0} · {1}. Choose another checkout or use the primary checkout.", "План не найден в выбранной копии {0} · {1}. Выберите другую копию или основную.", await hostName(candidates[0].hostId), location));
    throw new PlanNotFoundError(tr("No plan found in {0}. Choose a directory containing plan/waves and epics, or a processes.yaml file.", "План не найден в {0}. Укажите каталог с plan/waves и epics или processes.yaml режима процессов.", location));
  }
  async function hostName(hostId: string): Promise<string> {
    try { return (await bb.sdk.hosts.list()).find((host) => host.id === hostId)?.name ?? hostId; } catch { return hostId; }
  }
  const forget = (projectId: string) => { rootCache.delete(projectId); lastPlans.delete(projectId); boards.delete(projectId); };

  async function planSources(projectId: string): Promise<{ sources: SourceView[]; chosen: boolean }> {
    const project = await projectById(projectId);
    const sources = project.sources ?? [];
    const primary = primarySource(sources);
    const [hosts, override, chosen, active] = await Promise.all([
      bb.sdk.hosts.list(),
      bb.storage.kv.get<StoredRoot>(configKey(projectId)),
      bb.storage.kv.get<unknown>(sourceKey(projectId)).then(readStoredSource),
      detectRoot(project).catch(() => null),
    ]);
    const views = await Promise.all(sources.map(async (source): Promise<SourceView> => {
      const host = hosts.find((item) => item.id === source.hostId);
      const isDefault = source === primary;
      const base = { hostId: source.hostId, hostName: host?.name ?? source.hostId, path: source.path, isDefault, connected: host?.status === "connected" };
      const own = chosen?.hostId === source.hostId ? [{ hostId: source.hostId, rootPath: chosen.rootPath }] : [];
      const candidates = [...own, ...rootCandidates(source, override ?? null, isDefault)];
      const isActive = (root: string | null) => active !== null && active.hostId === source.hostId && root === active.rootPath;
      if (!base.connected) {
        const root = active?.hostId === source.hostId ? active.rootPath : null;
        return { ...base, planRoot: root, problem: "offline", detail: tr("host is not connected to bb", "машина не подключена к bb"), active: isActive(root) };
      }
      const { root, detail } = await firstPlanRoot(candidates, 8_000);
      if (root) return { ...base, planRoot: root.rootPath, problem: null, detail: null, active: isActive(root.rootPath) };
      return { ...base, planRoot: null, problem: detail ? "error" : "no-plan", detail: detail ?? tr("checkout has no plan/waves", "в копии нет plan/waves"), active: false };
    }));
    return { sources: sortSources(views), chosen: chosen !== null && sources.some((item) => item.hostId === chosen.hostId) };
  }

  async function setSource(projectId: string, hostId: string | null, sourcePath?: string): Promise<{ hostId: string | null; rootPath: string | null }> {
    const project = await projectById(projectId);
    if (hostId === null) {
      await bb.storage.kv.delete(sourceKey(projectId));
      forget(projectId);
      return { hostId: null, rootPath: null };
    }
    const source = (project.sources ?? []).find((item) => item.hostId === hostId && (sourcePath === undefined || item.path === sourcePath));
    if (!source) throw new Error(tr("This checkout is not in the project. Refresh the checkout list.", "Такой копии у проекта нет: обновите список копий"));
    const { root } = await firstPlanRoot(rootCandidates(source, null, false));
    if (root) {

      const stored = { hostId: root.hostId, rootPath: root.rootPath };
      await bb.storage.kv.set(sourceKey(projectId), stored);
      forget(projectId);
      return stored;
    }
    throw new Error(tr("No plan in checkout {0} · {1} (plan/waves or processes.yaml)", "В копии {0} · {1} нет плана (plan/waves или processes.yaml)", await hostName(hostId), source.path));
  }

  // The host reads files sequentially, and the
  // board re-reads the plan every 30 s. Closed epics in epics/archive/ do not change by the plan rules: their content
  // is reused for 2 minutes; the listing is read every time (a new or removed file shows at once), and `fresh` reads all.
  const archiveContent = new Map<string, { at: number; content: string }>();
  const ARCHIVE_REUSE_MS = 120_000;
  async function getPlan(projectId: string, fresh = false): Promise<PlanResult> {
    const project = await projectById(projectId);
    const { rootPath, hostId, processes } = await detectRoot(project);

    const listPlan = (directory: string) => listYaml(hostId, rootPath, directory)
      .catch((error) => { if (processes && classifyReadFailure(errorText(error)) === "missing") return []; throw error; });
    const filePaths = (await Promise.all([listPlan("plan/releases"), listPlan("plan/waves"), listPlan("epics")])
      .catch((error) => { rootCache.delete(projectId); throw error; })).flat();
    const files: SourceFile[] = [];
    const readErrors: string[] = [];
    // A pool of 16 reads (W-06b; were batches of 12 one after another, each waiting for its slowest file).
    const queue = [...filePaths];
    await Promise.all(Array.from({ length: Math.min(16, queue.length) }, async () => {
      for (let filePath = queue.shift(); filePath !== undefined; filePath = queue.shift()) await (async (filePath: string) => {
        const relativePath = path.relative(rootPath, filePath).replaceAll(path.sep, "/");
        if (relativePath.startsWith("../") || path.isAbsolute(relativePath)) return;
        const archived = relativePath.startsWith("epics/archive/");
        const reused = archived && !fresh ? archiveContent.get(`${hostId}:${filePath}`) : undefined;
        if (reused && Date.now() - reused.at < ARCHIVE_REUSE_MS) { files.push({ path: relativePath, content: reused.content }); return; }
        try {
          const file = await bb.sdk.files.read({ hostId, path: filePath, rootPath });
          if (file.contentEncoding !== "utf8") throw new Error(tr("expected UTF-8", "ожидался UTF-8"));
          files.push({ path: relativePath, content: file.content });
          if (archived) archiveContent.set(`${hostId}:${filePath}`, { at: Date.now(), content: file.content });
        } catch (cause) {
          readErrors.push(`${relativePath}: ${cause instanceof Error ? cause.message : String(cause)}`);
        }
      })(filePath);
    }));
    // The projection does not depend on the read order: sort by path, as the listing gave them.
    files.sort((a, b) => a.path.localeCompare(b.path));
    const plan = buildPlan(files);
    plan.errors.unshift(...readErrors);
    const result = { projectId, projectName: project.name, rootPath, hostId, processes, plan };
    lastPlans.set(projectId, { at: Date.now(), result });
    return result;
  }
  /** The latest plan of a project, for checks that only need its wave ids (W-06b: attach re-read the whole plan). */
  const lastPlans = new Map<string, { at: number; result: PlanResult }>();

  const boards = new Map<string, { at: number; result: BoardResult }>();
  async function getBoard(projectId: string, fresh = false): Promise<BoardResult> {
    const cached = boards.get(projectId);
    if (!fresh && cached && Date.now() - cached.at < 10_000) return cached.result;
    const project = await projectById(projectId);
    const { rootPath, hostId, processes } = await detectRoot(project);
    if (!processes) throw new Error(tr("Source {0} ({1}) has no {2} with kind: process-board", "В источнике {0} ({1}) нет {2} с kind: process-board", project.name, rootPath, PROCESSES_FILE));
    const configFile = await bb.sdk.files.read({ hostId, path: path.join(rootPath, PROCESSES_FILE), rootPath });
    if (configFile.contentEncoding !== "utf8") throw new Error(tr("{0}: expected UTF-8", "{0}: ожидался UTF-8", PROCESSES_FILE));
    const readErrors: string[] = [];
    const directories = parseProcessConfig(configFile.content).config?.processes.map((process) => process.dir) ?? [];
    const listed = (await Promise.all(directories.map((directory) => listYaml(hostId, rootPath, directory).catch((cause) => {
      readErrors.push(`${directory}/: ${classifyReadFailure(errorText(cause)) === "missing" ? tr("directory missing", "каталога нет") : tr("could not read directory: {0}", "каталог не прочитан: {0}", errorText(cause))}`);
      return [] as string[];
    })))).flat();
    const files = (await mapPool(listed, 16, async (filePath) => {
      const relativePath = path.relative(rootPath, filePath).replaceAll(path.sep, "/");
      if (relativePath.startsWith("../") || path.isAbsolute(relativePath)) return null;
      try {
        const file = await bb.sdk.files.read({ hostId, path: filePath, rootPath });
        if (file.contentEncoding !== "utf8") throw new Error(tr("expected UTF-8", "ожидался UTF-8"));
        return { path: relativePath, content: file.content };
      } catch (cause) {
        readErrors.push(`${relativePath}: ${errorText(cause)}`);
        return null;
      }
    })).filter((file): file is SourceFile => file !== null);
    const board = buildProcessBoard(configFile.content, files);
    board.errors.unshift(...readErrors.sort());
    const result = { projectId, projectName: project.name, rootPath, hostId, board };
    boards.set(projectId, { at: Date.now(), result });
    return result;
  }
  const boardMeta = ({ board: _board, ...meta }: BoardResult) => meta;

  async function lastActivityOf(projectId: string): Promise<PortfolioProjectInput["lastActivity"]> {
    try {
      const threads = await withTimeout(bb.sdk.threads.list({ projectId, limit: 25 }), 10_000);
      const top = threads.reduce<(typeof threads)[number] | null>((best, thread) => !best || thread.updatedAt > best.updatedAt ? thread : best, null);
      return top ? { at: top.updatedAt, threadId: top.id, title: top.title ?? top.titleFallback ?? top.id } : null;
    } catch { return null; }
  }

  const noPlan = new Map<string, { at: number; reason: string }>();
  async function portfolioPlan(project: Project, fresh: boolean): Promise<Pick<PortfolioProjectInput, "state" | "plan" | "reason">> {
    const absent = noPlan.get(project.id);
    if (!fresh && absent && Date.now() - absent.at < 60_000) return { state: "none", plan: null, reason: absent.reason };
    try {
      const recent = lastPlans.get(project.id);
      const result = !fresh && recent && Date.now() - recent.at < 60_000 ? recent.result : await withTimeout(getPlan(project.id), 30_000);
      if (result.plan.waves.length) return { state: "plan", plan: result.plan, reason: null };
      if (result.processes) return { state: "process", plan: result.plan, reason: null };
      return { state: "none", plan: null, reason: tr("no waves or plan directory found", "в плане нет волн (или каталога плана нет)") };
    } catch (cause) {
      if (!(cause instanceof PlanNotFoundError)) return { state: "error", plan: null, reason: errorText(cause) };
      noPlan.set(project.id, { at: Date.now(), reason: cause.message });
      return { state: "none", plan: null, reason: cause.message };
    }
  }
  const portfolios = new Map<string, { at: number; result: Omit<BoardResult, "board"> & { portfolio: PortfolioView } }>();
  async function getPortfolio(projectId: string, fresh = false) {
    const cached = portfolios.get(projectId);
    if (!fresh && cached && Date.now() - cached.at < 15_000) return cached.result;
    const source = await getBoard(projectId, fresh);
    const [projects, hosts] = await Promise.all([
      projectList().then((list) => list.filter((project) => project.kind === "standard")),
      bb.sdk.hosts.list().catch(() => null),
    ]);

    const offline = (project: Project) => {
      const primary = primarySource(project.sources ?? []);
      const host = primary && hosts ? hosts.find((item) => item.id === primary.hostId) : undefined;
      return primary && hosts && host?.status !== "connected" ? tr("host {0} is unavailable", "машина {0} недоступна", host?.name ?? primary.hostId) : null;
    };
    const inputs = await mapPool(projects, 4, async (project): Promise<PortfolioProjectInput> => {
      const down = offline(project);
      const [plan, lastActivity] = await Promise.all([
        down ? { state: "error" as const, plan: null, reason: down } : portfolioPlan(project, fresh),
        lastActivityOf(project.id),
      ]);
      return { id: project.id, name: project.name, ...plan, lastActivity };
    });
    const result = { ...boardMeta(source), portfolio: portfolioView(source.board, inputs, Date.now(), projectId) };
    portfolios.set(projectId, { at: Date.now(), result });
    return result;
  }
  async function getFlow(projectId: string, fresh = false) {
    const source = await getBoard(projectId, fresh);
    return { ...boardMeta(source), flow: flowView(source.board, Date.now()) };
  }
  async function getWeek(projectId: string, fresh = false) {
    const source = await getBoard(projectId, fresh);
    return { ...boardMeta(source), week: weekView(source.board, Date.now()) };
  }

  async function processProjectId(explicit: string | undefined, contextId: string | undefined): Promise<string> {
    if (explicit) return explicit;
    if (contextId) {
      const own = await projectById(contextId).then(detectRoot).catch(() => null);
      if (own?.processes) return contextId;
    }
    const projects = (await projectList()).filter((project) => project.kind === "standard");
    const found = (await mapPool(projects, 4, async (project) => (await withTimeout(detectRoot(project), 15_000).catch(() => null))?.processes ? project : null))
      .filter((project): project is Project => project !== null);
    if (found.length === 1) return found[0].id;
    if (found.length) throw new Error(tr("Multiple projects use process boards ({0}); specify project-id", "Режим процессов у нескольких проектов ({0}): укажите project-id", found.map((project) => `${project.id} ${project.name}`).join(", ")));
    throw new Error(tr("No bb project has {0} with kind: process-board; specify project-id", "Ни у одного проекта bb нет {0} с kind: process-board: укажите project-id", PROCESSES_FILE));
  }

  async function setRoot(projectId: string, rootPath: string): Promise<string> {
    await projectById(projectId);
    if (!path.isAbsolute(rootPath)) throw new Error(tr("The plan path must be absolute", "Путь к плану должен быть абсолютным"));
    const normalized = path.normalize(rootPath);
    // W-08a: with a chosen copy the path is a directory on that machine; otherwise — on the primary copy, as before.
    const chosen = readStoredSource(await bb.storage.kv.get<unknown>(sourceKey(projectId)));
    if (chosen) await bb.storage.kv.set(sourceKey(projectId), { hostId: chosen.hostId, rootPath: normalized });
    else await bb.storage.kv.set(configKey(projectId), { rootPath: normalized });
    forget(projectId);
    return normalized;
  }

  /** One plan file by its root-relative path, for the plugin's own file tab. Only plan directories are readable. */
  async function readPlanFile(projectId: string, relativePath: string) {
    const project = await projectById(projectId);
    const { rootPath, hostId } = await detectRoot(project);
    const normalized = planFilePath(relativePath);
    if (normalized === null) throw new Error(tr("File {0} is outside the plan", "Файл {0} не входит в план", relativePath));
    const absolutePath = path.join(rootPath, ...normalized.split("/"));
    let file: Awaited<ReturnType<typeof bb.sdk.files.read>>;
    try {
      file = await bb.sdk.files.read({ hostId, path: absolutePath, rootPath });
    } catch (cause) {
      // A host 404 means the file moved or was deleted; the tab must not show the raw error,

      if (classifyReadFailure(cause instanceof Error ? cause.message : String(cause)) === "missing") return { status: "missing" as const, path: normalized };
      throw cause;
    }
    if (file.contentEncoding !== "utf8") throw new Error(tr("{0}: expected UTF-8", "{0}: ожидался UTF-8", normalized));
    return { status: "ok" as const, path: normalized, absolutePath, hostId, content: file.content };
  }

  /**
   * Where a plan object is now (EP-035-T03). The plan of the last half minute answers when it places the object
   * somewhere other than the path that just failed; otherwise the plan is read again (the listings are always read
   * afresh, so a file moved into epics/archive/ shows at once; the archive content cache of getPlan is keyed by path).
   */
  async function locate(projectId: string, ref: PlanRef, missingPath?: string): Promise<PlanLocation | null> {
    const recent = lastPlans.get(projectId);
    if (recent && Date.now() - recent.at < 30_000) {
      const hit = locatePlanObject(recent.result.plan, ref);
      if (hit && hit.path !== missingPath) return hit;
      // Not in a complete plan of the last half minute: gone, without reading the whole plan again (a tab that says

      if (!hit && recent.result.plan.errors.length === 0) return null;
    }
    return locatePlanObject((await getPlan(projectId)).plan, ref);
  }

  /** A wave of the plan, or the plan of a copy of the project (`_plan:<hostId>:<rootPath>`, the header of the board). */
  async function assertWave(projectId: string, waveId: string): Promise<void> {
    const copy = parsePlanScope(waveId);
    if (copy) {
      const project = await projectById(projectId);
      if (!(project.sources ?? []).some((source) => source.hostId === copy.hostId)) throw new Error(tr("The project has no checkout on this host", "У проекта нет копии на этой машине"));
      return;
    }
    const recent = lastPlans.get(projectId);
    const known = recent && Date.now() - recent.at < 60_000 && recent.result.plan.waves.some((wave) => wave.id === waveId);
    // A wave seen in the last minute is trusted; otherwise (new wave, old cache) the plan is read again.
    const plan = known ? recent.result : await getPlan(projectId);
    if (!plan.plan.waves.some((wave) => wave.id === waveId)) throw new Error(tr("Wave {0} not found in this project", "Волна {0} не найдена в проекте", waveId));
  }

  async function sessionIds(projectId: string, waveId: string): Promise<string[]> {
    const stored = await bb.storage.kv.get<unknown>(sessionKey(projectId, waveId));
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
  }

  /** Plugin metadata of many threads: one request per 200 (bb 0.46) instead of one per thread; threads without it are absent. */
  async function metadataOf(threadIds: readonly string[], pluginId?: string): Promise<Map<string, Record<string, unknown>>> {
    const out = new Map<string, Record<string, unknown>>();
    for (let index = 0; index < threadIds.length; index += 200) {
      const { threads } = await bb.sdk.threads.experimental_listPluginMetadata({ threadIds: threadIds.slice(index, index + 200), ...(pluginId ? { pluginId } : {}) });
      for (const item of threads) out.set(item.threadId, item.metadata as Record<string, unknown>);
    }
    return out;
  }
  async function waveSessions(projectId: string, waveId: string, providers: Map<string, AgentProvider>) {
    const ids = await sessionIds(projectId, waveId);
    const metadataById = await metadataOf(ids).catch(() => new Map<string, Record<string, unknown>>());
    const rows = await Promise.all(ids.map(async (threadId) => {
      try {
        const thread = await bb.sdk.threads.get({ threadId });
        const metadata = metadataById.get(threadId) ?? {};
        if (thread.projectId !== projectId || thread.deletedAt !== null || metadata.projectId !== projectId || metadata.waveId !== waveId) return null;
        const pendingInteractions = thread.archivedAt === null ? await bb.sdk.threads.interactions.list({ threadId }) : [];
        const provider = providers.get(thread.providerId);
        return { id: thread.id, title: thread.title ?? thread.titleFallback ?? thread.id,
          providerId: thread.providerId,
          provider: { id: thread.providerId, logoUrl: provider?.logoUrl ?? null, icon: provider?.icon ?? null,
            strings: { iconTint: provider?.strings?.iconTint ?? null } },
          status: thread.status, runtimeStatus: thread.runtime.displayStatus,
          hasPendingInteraction: pendingInteractions.length > 0,
          queuedWork: thread.queuedMessageCount > 0 ? "waiting" : "none",
          archived: thread.archivedAt !== null, updatedAt: thread.updatedAt };
      } catch { return null; }
    }));
    return rows.filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function attachSession(projectId: string, waveId: string, threadId: string): Promise<void> {
    await assertWave(projectId, waveId);
    const thread = await bb.sdk.threads.get({ threadId });
    if (thread.projectId !== projectId) throw new Error(tr("Session belongs to a different project", "Сессия принадлежит другому проекту"));
    const metadata = await bb.sdk.threads.getPluginMetadata({ threadId });
    const previousWave = typeof metadata.waveId === "string" ? metadata.waveId : null;
    const previousProject = typeof metadata.projectId === "string" ? metadata.projectId : null;
    if (previousWave && previousProject && (previousWave !== waveId || previousProject !== projectId)) {
      const oldIds = await sessionIds(previousProject, previousWave);
      await bb.storage.kv.set(sessionKey(previousProject, previousWave), oldIds.filter((id) => id !== threadId));
    }
    await bb.sdk.threads.updatePluginMetadata({ threadId, set: { projectId, waveId } });
    const ids = await sessionIds(projectId, waveId);
    if (!ids.includes(threadId)) await bb.storage.kv.set(sessionKey(projectId, waveId), [...ids, threadId]);
  }

  async function detachSession(projectId: string, waveId: string, threadId: string): Promise<void> {
    const thread = await bb.sdk.threads.get({ threadId });
    if (thread.projectId !== projectId) throw new Error(tr("Session belongs to a different project", "Сессия принадлежит другому проекту"));
    const metadata = await bb.sdk.threads.getPluginMetadata({ threadId });
    if (metadata.projectId === projectId && metadata.waveId === waveId)
      await bb.sdk.threads.updatePluginMetadata({ threadId, remove: ["projectId", "waveId"] });
    const ids = await sessionIds(projectId, waveId);
    await bb.storage.kv.set(sessionKey(projectId, waveId), ids.filter((id) => id !== threadId));
  }

  bb.rpc.register(rpcContract, {
    projects_list: async () => {
      const [projects, hosts] = await Promise.all([projectList(), bb.sdk.hosts.list()]);
      return { projects: projectOptions(projects, hosts) };
    },
    plan_get: ({ projectId, fresh }) => getPlan(projectId, fresh === true),
    plan_set_root: async ({ projectId, rootPath }) => ({ rootPath: await setRoot(projectId, rootPath) }),
    plan_clear_root: async ({ projectId }) => {

      await Promise.all([bb.storage.kv.delete(configKey(projectId)), bb.storage.kv.delete(sourceKey(projectId))]);
      forget(projectId);
      return { cleared: true };
    },
    plan_sources: ({ projectId }) => planSources(projectId),
    plan_set_source: ({ projectId, hostId, path: sourcePath }) => setSource(projectId, hostId, sourcePath),
    plan_read_file: ({ projectId, path: relativePath }) => readPlanFile(projectId, relativePath),
    plan_locate: async ({ projectId, ref, missingPath }) => ({ location: await locate(projectId, ref, missingPath) }),
    process_portfolio: ({ projectId, fresh }) => getPortfolio(projectId, fresh === true),
    process_flow: ({ projectId, fresh }) => getFlow(projectId, fresh === true),
    process_week: ({ projectId, fresh }) => getWeek(projectId, fresh === true),
    wave_sessions_list: async ({ projectId, waveId }) => {
      await projectById(projectId);
      const providers = new Map((await bb.sdk.providers.list()).map((provider) => [provider.id, provider]));
      return { sessions: await waveSessions(projectId, waveId, providers) };
    },
    wave_sessions_overview: async ({ projectId, waveIds }) => {
      await projectById(projectId);
      const providers = new Map((await bb.sdk.providers.list()).map((provider) => [provider.id, provider]));
      const waves = await Promise.all([...new Set(waveIds)].map(async (waveId) =>
        ({ waveId, sessions: await waveSessions(projectId, waveId, providers) })));
      return { waves };
    },
    wave_session_attach: async ({ projectId, waveId, threadId }) => {
      await attachSession(projectId, waveId, threadId);
      return { attached: true };
    },
    wave_session_detach: async ({ projectId, waveId, threadId }) => {
      await detachSession(projectId, waveId, threadId);
      return { detached: true };
    },
  });

  bb.cli.register({
    name: "plan-board",
    summary: "Read project waves, epics and tasks; configure the plan root; process mode portfolio, flow and week",
    commands: [
      { name: "projects", summary: "List BB projects", usage: "bb plan-board projects" },
      { name: "where", summary: "Show current waves", usage: "bb plan-board where [project-id] [--json]" },
      { name: "root", summary: "Show the detected plan root", usage: "bb plan-board root [project-id]" },
      { name: "connect", summary: "Set a project's plan root", usage: "bb plan-board connect <project-id> <absolute-path>" },
      { name: "auto", summary: "Restore automatic root discovery", usage: "bb plan-board auto <project-id>" },
      { name: "portfolio", summary: "Process mode: BB projects by direction with wave, blockers, lateness and open orders", usage: "bb plan-board portfolio [project-id] [--json]" },
      { name: "flow", summary: "Process mode: open items by column with norms (in norm, soon, breached)", usage: "bb plan-board flow [project-id] [--json]" },
      { name: "week", summary: "Process mode: the last 7 days closed, norm breaches, recurring duties", usage: "bb plan-board week [project-id] [--json]" },
    ],
    async run(argv, context) {
      const [command, ...args] = argv.filter((arg) => arg !== "--json");
      const json = argv.includes("--json");
      const projectId = args[0] ?? context.projectId;
      try {
        if (command === "projects") {
          const projects = (await bb.sdk.projects.list()).filter((item) => item.kind === "standard")
            .map((item) => ({ id: item.id, name: item.name }));
          return { exitCode: 0, stdout: json ? JSON.stringify(projects) : projects.map((item) => `${item.id}\t${item.name}`).join("\n") };
        }
        if (command === "connect" && args.length === 2) {
          const rootPath = await setRoot(args[0], args[1]);
          return { exitCode: 0, stdout: tr("Plan {0}: {1}", "План {0}: {1}", args[0], rootPath) };
        }
        if (command === "auto" && args.length === 1) {
          await bb.storage.kv.delete(configKey(args[0]));
          return { exitCode: 0, stdout: tr("Auto-detect plan: {0}", "Автообнаружение плана: {0}", args[0]) };
        }
        if ((command === "portfolio" || command === "flow" || command === "week") && args.length <= 1) {
          const id = await processProjectId(args[0], context.projectId);
          if (command === "portfolio") {
            const result = await getPortfolio(id);
            return { exitCode: 0, stdout: json ? JSON.stringify(result) : portfolioText(result.projectName, result.portfolio) };
          }
          if (command === "flow") {
            const result = await getFlow(id);
            return { exitCode: 0, stdout: json ? JSON.stringify(result) : flowText(result.projectName, result.flow) };
          }
          const result = await getWeek(id);
          return { exitCode: 0, stdout: json ? JSON.stringify(result) : weekText(result.projectName, result.week) };
        }
        if ((command === "where" || command === "root") && projectId) {
          const result = await getPlan(projectId);
          if (command === "root") return { exitCode: 0, stdout: result.rootPath };
          if (json) return { exitCode: 0, stdout: JSON.stringify(result) };
          const lines = [
            `${result.projectName}: ${result.plan.releases.map((release) => `${release.id} ${release.doneEpics}/${release.totalEpics}`).join(", ")}`,
            ...result.plan.waves.map((wave) => tr("{0}\t{1}\t{2}/{3}\tarchived {4}", "{0}\t{1}\t{2}/{3}\tархив {4}", wave.id, displayProjectionStatus(wave.status), wave.done, wave.total, wave.archived)),
          ];
          if (result.plan.errors.length) lines.push(tr("Errors: {0}", "Ошибки: {0}", result.plan.errors.join("; ")));
          return { exitCode: 0, stdout: lines.join("\n") };
        }
        return { exitCode: 1, stderr: "Usage: bb plan-board projects | where [project-id] [--json] | root [project-id] | connect <project-id> <absolute-path> | auto <project-id> | portfolio|flow|week [project-id] [--json]" };
      } catch (cause) {
        return { exitCode: 1, stderr: cause instanceof Error ? cause.message : String(cause) };
      }
    },
  });
}
