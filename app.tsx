import { tr, displayProjectionStatus, chooseLanguage, language, locale } from "./i18n.ts";
import { openFixedTab, registerNavPanel } from "./bb-compat.ts";
import { projectMatches, type ProjectOption } from "./project-search";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { definePluginApp, experimental_FileLink, experimental_NewThreadComposer as NewThreadComposer, experimental_ProviderIcon as ProviderIcon,
  experimental_SourceCode as SourceCode, experimental_useAppPanel, experimental_useFixedTabTarget, ThreadChat, useBbContext, useBbNavigate, useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import { blockEnd } from "./lib/yaml-block";
import { classifyReadFailure, goneText, isPlanRef, lineInContent, locatePlanObject, refFromTarget, type PlanLocation, type PlanRef } from "./lib/plan-locate";
import type { rpcContract } from "./server";
import type { PlanEpic, PlanProjection, PlanWave } from "./model";
import { sessionStatus, type SessionState } from "./session-status";
import { parsePlanScope, planScopeId } from "./plan-sources";
import { createLatest, FEEDBACK, useCommand, useDelayedFlag } from "./feedback";
import { BusyIcon, BusyOverlay, busyProps, InlineError, Skeleton, StaleNote } from "./feedback-ui";
import "./feedback.css";
import "./ui/theme.css";
import { toast } from "sonner";
import { Icon } from "./ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover";
import { useWorkbenchFocus } from "./focus-contract";
import { attentionWave } from "./lib/attention";
import type { FlowView, PortfolioRow, PortfolioView, WeekView } from "./process-model";
import { FlowScreen, PortfolioScreen, PortfolioSkeleton, PROCESS_VIEWS, type ProcessViewId, ViewSwitch, WeekScreen } from "./ui/process-views";
import {
  CUTOFF_NAMES, counted, pluralWord, cutoffMark, demoMark, EPIC_ORDER, EPIC_STATUS, epicKey, epicMark, epicNote, epicWaitsForHuman, HUMAN_MARK, isGateClosed, SESSION_ORDER,
  SESSION_STATES, type StatusMark, TASK_STATUS, taskMark, W, WAVE_LEGEND, waveMark,
} from "./ui/status";

const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

/** True once `flag` has held for `ms` (the design system's 150 ms): fast answers show no indicator at all (W-06b). */

function BoardSkeleton() {
  return <div role="status" aria-label={tr("Loading plan…", "Загружаю план…")} aria-busy="true" data-plan-skeleton="" style={{ display: "grid", gap: 8, paddingTop: 14 }}>
    <div style={{ display: "grid", gap: 8, paddingBottom: 8 }}><span className="fb-skel" style={{ width: "12%" }} /><span className="fb-skel" style={{ height: 16, width: "44%" }} /><span className="fb-skel" style={{ width: "58%" }} /></div>
    {[60, 46, 54].map((width, index) => <div key={index} className="pb-wave" style={{ display: "grid", gap: 10, padding: "12px 12px 12px 40px", overflow: "hidden" }}>
      <span className="fb-skel" style={{ width: "22%" }} />
      <span className="fb-skel" style={{ height: 14, width: `${width}%` }} />
      <span style={{ display: "flex", flexWrap: "wrap", gap: 4, minWidth: 0 }}>{Array.from({ length: 5 - index }, (_, tile) => <span key={tile} className="fb-skel" style={{ width: 72, height: 28, borderRadius: 6 }} />)}</span>
    </div>)}
  </div>;
}

type PlanResult = { projectId: string; projectName: string; rootPath: string; hostId: string; processes?: boolean; plan: PlanProjection };
type ProcessSource = { projectId: string; projectName: string; rootPath: string; hostId: string };
type ProcessDataView = Exclude<ProcessViewId, "waves">;

type ProcessResults = {
  portfolio?: { result: ProcessSource & { portfolio: PortfolioView }; at: number };
  flow?: { result: ProcessSource & { flow: FlowView }; at: number };
  week?: { result: ProcessSource & { week: WeekView }; at: number };
};
const RECENT_KEY = "plan-board:recent-projects";
const recentProjects = (): string[] => { try { return JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]"); } catch { return []; } };
const rememberProject = (id: string) => window.localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentProjects().filter((item) => item !== id)].slice(0, 8)));
const shortPath = (path: string | null) => path?.replace(/^\/Users\/[^/]+/, "~") ?? "";
const shortRemote = (remote: string | null) => remote?.replace(/^git@[^:]+:/, "").replace(/^https?:\/\/[^/]+\//, "").replace(/\.git$/, "") ?? "";

function ProjectPicker({ projects, value, onChange, loading = false }: { projects: ProjectOption[]; value: string; onChange: (id: string) => void; loading?: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const current = projects.find((item) => item.id === value);
  const recent = recentProjects();
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const workbenchFocus = useWorkbenchFocus();
  const [everything, setEverything] = useState(false);
  const focused = workbenchFocus.projectIds && !everything ? workbenchFocus.projectIds : null;
  const matches = projects
    .filter((item) => !focused || focused.has(item.id))
    .filter((item) => projectMatches(item, terms))
    .sort((a, b) => {
      const ra = recent.indexOf(a.id), rb = recent.indexOf(b.id);
      if (!terms.length && (ra >= 0 || rb >= 0)) return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
      const sa = a.name.toLowerCase().startsWith(terms[0] ?? "") ? 0 : 1, sb = b.name.toLowerCase().startsWith(terms[0] ?? "") ? 0 : 1;
      return sa - sb || a.name.localeCompare(b.name);
    });
  useEffect(() => { listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);
  const choose = (id: string) => { onChange(id); rememberProject(id); setOpen(false); setQuery(""); };
  const empty = loading ? tr("Loading projects…", "Загружаю проекты…") : tr("Choose a project", "Выберите проект");
  const label = current ? tr("Project: {0}{1}. Choose another project", "Проект: {0}{1}. Выбрать другой", current.name, current.path ? ` · ${shortPath(current.path)}` : "") : empty;
  return <Popover open={open} onOpenChange={(next) => { setOpen(next); setActive(0); if (!next) setQuery(""); }}>
    <PopoverTrigger asChild>
      <button type="button" className="pb-ctx" aria-label={label} title={label} data-plan-picker="">
        <Icon name="folder-git-2" />
        <b className="pb-trunc">{current?.name ?? empty}</b>
        {current?.path && <span className="pb-ctx__path">{shortPath(current.path)}</span>}
        <Icon name="chevrons-up-down" />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-[min(28rem,calc(100vw-2rem))] p-0" mobileTitle={tr("Project picker", "Выбор проекта")} autoFocusRef={inputRef}>
      <div className="pb-pop">
        <label className="pb-field pb-field--bare"><Icon name="search" />
          <input ref={inputRef} value={query} placeholder={tr("Name, path, repository, or host…", "Название, путь, репозиторий или машина…")} aria-label={tr("Search projects", "Поиск проекта")}
            aria-controls="plan-projects" aria-activedescendant={matches[active] ? `plan-project-${active}` : undefined}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(index + 1, matches.length - 1)); }
              else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
              else if (event.key === "Enter" && matches[active]) { event.preventDefault(); choose(matches[active].id); }
            }} />
        </label>
        <div className="pb-label pb-focus-row">
          <span>{terms.length ? tr("Matches: {0}", "Найдено: {0}", matches.length) : focused ? tr("Focus “{0}”: {1}", "Фокус «{0}»: {1}", workbenchFocus.label ?? "", matches.length) : tr("Recent and all projects", "Недавние и все проекты")}</span>
          {workbenchFocus.projectIds && <button type="button" className="pb-focus-scope" aria-pressed={everything} onClick={() => { setEverything((value) => !value); setActive(0); }}>
            <Icon name="focus" />{everything ? tr("Focus only", "Только фокус") : tr("All projects", "Все проекты")}</button>}
        </div>
        <ul ref={listRef} id="plan-projects" role="listbox" aria-label={tr("Projects", "Проекты")} className="pb-pop__list">
          {matches.map((item, index) => <li key={item.id} id={`plan-project-${index}`} data-index={index} role="option" aria-selected={item.id === value}
            data-active={index === active} className="pb-option" onMouseEnter={() => setActive(index)} onClick={() => choose(item.id)}>
            <Icon name={!terms.length && recent.includes(item.id) ? "history" : "folder-git-2"} />
            <span className="pb-option__body"><span className="pb-option__name">{item.name}</span>
              <span className="pb-option__detail">{[shortPath(item.path), shortRemote(item.remote)].filter(Boolean).join(" · ") || tr("unknown path", "путь неизвестен")}</span></span>
            {item.id === value && <Icon name="check" className="pb-option__mark" />}
          </li>)}
          {!matches.length && <li className="pb-note">{tr("No matches. Try a different query.", "Ничего не найдено — измените запрос.")}</li>}
        </ul>
      </div>
    </PopoverContent>
  </Popover>;
}
type PlanSource = { hostId: string; hostName: string; path: string; isDefault: boolean; connected: boolean; planRoot: string | null;
  problem: "offline" | "no-plan" | "error" | null; detail: string | null; active: boolean };
const SOURCE_PROBLEM: Record<NonNullable<PlanSource["problem"]>, string> = { offline: tr("host unavailable", "машина недоступна"), "no-plan": tr("no plan", "плана нет"), error: tr("did not respond", "не ответила") };

function SourcePicker({ sources, loading, error, hostId, rootPath, chosen, onOpen, onPick }: {
  sources: PlanSource[] | null; loading: boolean; error: string | null; hostId: string | null; rootPath: string | null; chosen: boolean;
  onOpen: () => void; onPick: (source: PlanSource | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const current = sources?.find((item) => item.active) ?? sources?.find((item) => item.hostId === hostId && item.planRoot === rootPath) ?? null;
  const name = current?.hostName ?? (loading ? tr("Looking for checkouts…", "Ищу копии…") : tr("Checkout", "Копия"));
  const where = rootPath ? shortPath(rootPath) : "";
  const options = sources ?? [];
  const pickable = (item: PlanSource) => item.planRoot !== null && item.problem === null;
  const choose = (item: PlanSource | null) => { if (item && !pickable(item)) return; setOpen(false); onPick(item); };
  const label = tr("Plan from {0}{1}. Choose another host or checkout", "План из копии: {0}{1}. Выбрать другую машину или копию", name, where ? ` · ${where}` : "");
  return <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { onOpen(); setActive(Math.max(0, options.findIndex((item) => item.active))); } }}>
    <PopoverTrigger asChild>
      <button type="button" className="pb-ctx" aria-label={label} title={label} data-plan-source-picker="">
        <Icon name="monitor" />
        <b className="pb-trunc">{name}</b>
        {where && <span className="pb-ctx__path">{where}</span>}
        <Icon name="chevrons-up-down" />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-[min(30rem,calc(100vw-2rem))] p-0" mobileTitle={tr("Project checkout", "Копия проекта")} autoFocusRef={listRef}>
      <div className="pb-pop">
        <div className="pb-label">{loading && !sources ? tr("Looking for the plan in project checkouts…", "Ищу план в копиях проекта…") : tr("Hosts and project checkouts", "Машины и копии проекта")}</div>
        {error && <div style={{ padding: "0 8px 8px" }}><InlineError onRetry={onOpen}>{tr("Could not list checkouts:", "Не удалось получить список копий:")} {error}</InlineError></div>}
        <ul ref={listRef} tabIndex={0} role="listbox" aria-label={tr("Project checkouts", "Копии проекта")} className="pb-pop__list" data-plan-sources=""
          aria-activedescendant={options[active] ? `plan-source-${active}` : undefined}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(index + 1, options.length - 1)); }
            else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
            else if (event.key === "Enter" && options[active]) { event.preventDefault(); choose(options[active]); }
          }}>
          {options.map((item, index) => <li key={`${item.hostId}:${item.path}`} id={`plan-source-${index}`} role="option" aria-selected={item.active}
            aria-disabled={!pickable(item) || undefined} data-active={index === active} className="pb-option"
            style={pickable(item) ? undefined : { cursor: "not-allowed" }} onMouseEnter={() => setActive(index)} onClick={() => choose(item)}>
            <Icon name={item.problem === "offline" ? "unplug" : "monitor"} />
            <span className="pb-option__body">
              <span className="pb-option__name">{item.hostName}{item.isDefault ? tr(" · primary", " · основная") : ""}</span>
              <span className="pb-option__detail" title={item.planRoot ?? item.path}>{shortPath(item.planRoot ?? item.path)}{item.problem ? ` · ${SOURCE_PROBLEM[item.problem]}` : ""}</span>
            </span>
            {item.active && <Icon name="check" className="pb-option__mark" />}
          </li>)}
          {!options.length && !loading && !error && <li className="pb-note">{tr("This project has no checkouts on bb hosts.", "У проекта нет копий на машинах bb.")}</li>}
        </ul>
        {chosen && <div style={{ padding: 4, borderTop: "1px solid var(--pb-hairline)" }}>
          <button type="button" className="pb-option" onClick={() => choose(null)}><Icon name="rotate-ccw" />
            <span className="pb-option__body"><span className="pb-option__name">{tr("Primary checkout", "Основная копия")}</span><span className="pb-option__detail">{tr("use automatic plan discovery", "искать план, как без выбора копии")}</span></span></button>
        </div>}
      </div>
    </PopoverContent>
  </Popover>;
}
type WaveSessionTarget = { projectId: string; waveId: string; summary: string; sessionId?: string };
type WaveSession = { id: string; title: string; providerId: string;
  provider: { id: string; logoUrl: string | null; icon: { glyph: string } | null;
    strings: { iconTint: { light: string; dark: string } | null } };
  status: string; runtimeStatus: string;
  hasPendingInteraction: boolean; queuedWork: string; archived: boolean; updatedAt: number };
const FilePreviewLink = experimental_FileLink;
const sessionsChangedEvent = "plan-board:sessions-changed";
const notifySessionsChanged = (projectId: string) => window.dispatchEvent(new CustomEvent(sessionsChangedEvent, { detail: { projectId } }));
const waveSessionTab = {
  panelId: "plan", id: "wave-session", title: tr("Sessions", "Сессии"), icon: "MessagesSquare", layout: "flush" as const,
  experimental_target: { validate(value: unknown): value is WaveSessionTarget {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      && typeof (value as WaveSessionTarget).projectId === "string"
      && typeof (value as WaveSessionTarget).waveId === "string"
      && typeof (value as WaveSessionTarget).summary === "string"
      && ((value as WaveSessionTarget).sessionId === undefined || typeof (value as WaveSessionTarget).sessionId === "string");
  } },
};

/** `ref` — the wave, epic or task shown (EP-035-T03): the tab finds it again when its file moves; older targets have none. */
type PlanFileTarget = { projectId: string; path: string; line: number; title: string; ref?: PlanRef };
const planFileTab = {
  panelId: "plan", id: "plan-file", title: tr("Plan file", "Файл плана"), icon: "File", layout: "flush" as const,
  experimental_target: { validate(value: unknown): value is PlanFileTarget {
    const target = value as PlanFileTarget;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      && typeof target.projectId === "string" && typeof target.path === "string"
      && Number.isInteger(target.line) && target.line > 0 && typeof target.title === "string"
      && (target.ref === undefined || isPlanRef(target.ref));
  } },
};
/** The board tells an open file tab about every plan it reads (each 30 s poll too): a moved object is followed at once. */
const planLoadedEvent = "plan-board:plan-loaded";
type PlanLoadedDetail = { projectId: string; plan: PlanProjection };

const cutoffNames: Record<string, string> = {
  requirements: tr("Requirements", "Требования"), security: tr("Security", "Безопасность"), "code-quality": tr("Code", "Код"),
  "data-consistency": tr("Data", "Данные"), "docs-drift": tr("Documentation", "Документация"),
};

type PlanFileLinkProps = { projectId: string; hostId: string; rootPath: string; path: string; line: number; title: string; planRef?: PlanRef };

/** Absolute host path of a root-relative plan file, for bb's own file preview. */
function absolutePlanPath(rootPath: string, path: string): string {
  const separator = rootPath.includes("\\") ? "\\" : "/";
  return rootPath.replace(/[\\/]$/, "") + separator + path.replaceAll("/", separator);
}

/**
 * A plain click opens the plugin's own file tab with the block highlighted. The anchor keeps
 * bb's file preview as its href and fallback, so modified clicks and surfaces without a side
 * panel still work. The plugin tab does not depend on which file opener the user installed:
 * a third-party opener that only serves thread workspaces cannot blank the text here.
 */
function usePlanFileOpener({ projectId, path, line, title, planRef }: Pick<PlanFileLinkProps, "projectId" | "path" | "line" | "title" | "planRef">) {
  const panel = experimental_useAppPanel();
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target: PlanFileTarget = { projectId, path, line, title, ...(planRef ? { ref: planRef } : {}) };
    if (openFixedTab(panel, { surface: { kind: "current" }, tab: planFileTab, target })) event.preventDefault();
  };
}

function FileLink({ children, ...props }: PlanFileLinkProps & { children: ReactNode }) {
  const open = usePlanFileOpener(props);
  return <FilePreviewLink
    target={{ kind: "host", hostId: props.hostId, path: absolutePlanPath(props.rootPath, props.path) }}
    location={{ kind: "line", line: props.line, column: null }}
    onClick={open}
    className="pb-task__link"
  >{children}</FilePreviewLink>;
}

function IconFileLink({ label, compact = false, ...props }: PlanFileLinkProps & { label: string; compact?: boolean }) {
  const open = usePlanFileOpener(props);
  return <FilePreviewLink
    target={{ kind: "host", hostId: props.hostId, path: absolutePlanPath(props.rootPath, props.path) }}
    location={{ kind: "line", line: props.line, column: null }}
    onClick={open}
    aria-label={label}
    title={label}
    className={compact ? "pb-btn pb-btn--ghost pb-btn--sm pb-btn--icon" : "pb-btn pb-btn--ghost pb-btn--icon"}
  ><Icon name="file-code" /></FilePreviewLink>;
}

function CopyIdButton({ id, onCopy, className = "" }: { id: string; onCopy: (id: string) => void; className?: string }) {
  return <button type="button" className={`pb-id ${className}`} aria-label={tr("Copy identifier {0}", "Скопировать номер {0}", id)} title={tr("Copy {0}", "Скопировать {0}", id)} onClick={() => onCopy(id)}>{id}</button>;
}

function TaskList({ epic, projectId, hostId, rootPath, onCopy }: { epic: PlanEpic; projectId: string; hostId: string; rootPath: string; onCopy: (id: string) => void }) {
  if (epic.tasks.length === 0) return <p className="pb-banner pb-banner--quiet"><Icon name="list-todo" />{tr("Tasks will appear when the epic starts.", "Задачи появятся при старте эпика.")}</p>;
  const nextId = (epic.tasks.find((task) => task.status === "in_progress") ?? epic.tasks.find((task) => task.status === "pending"))?.id ?? null;
  return <ul className="pb-tasks" aria-label={tr("Tasks for epic {0}", "Задачи эпика {0}", shortEpicId(epic.id))}>
    {epic.tasks.map((task) => {
      const mark = taskMark(task);
      const next = task.id === nextId;
      const word = task.status === "in_progress" || task.status === "blocked" || task.status === "cancelled" ? mark.word.toLowerCase() : next ? tr("next", "следующая") : null;
      return <li key={task.id} className="pb-task" data-status={task.status} data-tone={mark.tone} data-next={next || undefined} aria-current={next ? "step" : undefined}>
        <Icon name={mark.icon} label={mark.word} />
        <CopyIdButton id={task.id} onCopy={onCopy} className="pb-id--quiet" />
        <span className="pb-task__body">
          <FileLink projectId={projectId} hostId={hostId} rootPath={rootPath} path={epic.path} line={task.line} title={`${task.id} · ${task.title}`} planRef={{ kind: "task", id: task.id }}>{task.title}</FileLink>
          {word && <span className="pb-task__word" data-tone={next && task.status === "pending" ? "idle" : mark.tone}>{word}</span>}
        </span>
        {task.status === "blocked" && task.blockedReason && <span className="pb-task__why" data-tone={mark.tone}><Icon name={mark.icon} />{task.blockedReason}</span>}
      </li>;
    })}
  </ul>;
}

function EpicDetails({ epic, projectId, hostId, rootPath, onCopy }: { epic: PlanEpic; projectId: string; hostId: string; rootPath: string; onCopy: (id: string) => void }) {
  const doneTasks = epic.tasks.filter((task) => task.status === "done").length;
  const share = epic.tasks.length ? Math.round(doneTasks / epic.tasks.length * 100) : 0;
  const mark = epicMark(epic);
  const note = epicNote(epic);
  const word = epic.displayStatus === "blocked" && epic.displayStatus !== epic.status && mark !== HUMAN_MARK ? tr("Blocked by tasks", "Заблокирован по задачам") : mark.word;
  const id = shortEpicId(epic.id);
  return <section className="pb-epic" data-wash={mark.tone} aria-label={tr("Epic {0}", "Эпик {0}", epic.id)}>
    <div className="pb-epic__head">
      <StatusMarkView mark={mark} word={word} title={tr("{0} · {1}; in YAML: {2}", "{0} · {1}; в YAML: {2}", mark.letter, word, epic.status)} />
      <CopyIdButton id={id} onCopy={onCopy} />
      <IconFileLink compact projectId={projectId} hostId={hostId} rootPath={rootPath} path={epic.path} line={epic.line} title={`${epic.id} · ${epic.summary}`} planRef={{ kind: "epic", id: epic.id }} label={tr("Open epic {0} in source", "Открыть эпик {0} в файле", epic.id)} />
      {epic.archived && <span className="pb-badge"><Icon name="archive" />{tr("archived", "в архиве")}</span>}
    </div>
    <h3 className="pb-epic__title">{epic.summary}</h3>
    <div className="pb-epic__meta">
      <span>{epic.stream}</span>
      {epic.tasks.length ? <>
        <span>{tr("Tasks:", "Задачи:")} <b className="pb-num" style={{ color: "var(--foreground)" }}>{doneTasks}</b> {tr("of", "из")} {epic.tasks.length} {tr("complete", "готово")}</span>
        <span className="pb-progress" role="img" aria-label={tr("{0}% of tasks complete", "Готово {0} % задач", share)}><i style={{ width: `${share}%` }} /></span>
      </> : <span>{tr("no tasks yet", "задач пока нет")}</span>}
      {epic.dependsOn.length > 0 && <span className="pb-stat pb-stat--quiet" title={tr("Epic dependencies", "Зависит от эпиков")}><Icon name="git-branch" />{tr("after", "после")} {epic.dependsOn.join(", ")}</span>}
    </div>
    {note && <p className="pb-banner pb-banner--quiet"><Icon name="info" />{note}</p>}
    {epic.blockedReason && <p className={`pb-banner ${mark === HUMAN_MARK ? "pb-banner--waiting" : "pb-banner--warn"}`}><Icon name={mark === HUMAN_MARK ? "hand" : "circle-slash"} /><span className="pb-banner__text">{tr("Reason:", "Причина:")} {epic.blockedReason}</span></p>}
    <TaskList epic={epic} projectId={projectId} hostId={hostId} rootPath={rootPath} onCopy={onCopy} />
  </section>;
}

function providerName(id: string): string {
  if (id.includes("claude")) return "Claude";
  if (id.includes("codex")) return "Codex";
  if (id === "pi") return "Pi";
  return id;
}

function SessionIcons({ sessions, of, openSessions }: { sessions: WaveSession[]; of: string; openSessions: (sessionId?: string) => void }) {
  if (sessions.length === 0) return null;
  const visible = sessions.slice(0, 6);
  const hidden = sessions.slice(6);
  const states = sessions.map((session) => sessionStatus(session).state);
  const say = (["needs-input", "error"] as const).map((state) => [state, states.filter((item) => item === state).length] as const).filter(([, count]) => count > 0);
  return <span role="group" aria-label={tr("{0} sessions: {1}", "Сессии {0}: {1}", of, sessions.length)} className="pb-sess">
    <span className="pb-count" aria-hidden="true">{sessions.length}</span>
    {visible.map((session) => {
      const presentation = sessionStatus(session);
      const label = `${providerName(session.providerId)} · ${presentation.label} · ${session.title}`;
      return <button key={session.id} type="button" className="pb-sess__chip" data-state={presentation.state} aria-label={tr("Open session: {0}", "Открыть сессию: {0}", label)} title={label} onClick={() => openSessions(session.id)}>
        <ProviderIcon providerKind="agent" provider={session.provider} aria-hidden="true" className="h-4 w-4" />
      </button>;
    })}
    {hidden.length > 0 && <button type="button" className="pb-sess__chip pb-sess__more" aria-label={tr("Show {0} more for {1}", "Показать ещё {0} {1}", counted(hidden.length, W.session), of)}
      title={hidden.map((session) => `${providerName(session.providerId)} · ${sessionStatus(session).label}`).join("\n")} onClick={() => openSessions()}>+{hidden.length}</button>}
    {say.map(([state, count]) => <span key={state} className="pb-sess__say" data-tone={SESSION_STATES[state].tone ?? undefined}><i aria-hidden="true" />{counted(count, SESSION_STATES[state].say!)}</span>)}
  </span>;
}

const shortWaveId = (id: string) => id.match(/^W-\d+[a-z]*/)?.[0] ?? id;

const shortDate = (iso: string) => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(iso));
const fullDate = (iso: string) => new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(iso));
function waveTiming(wave: PlanWave) {
  const week = wave.targetWeek ?? null;
  const due = wave.dueDate ?? null;
  const late = wave.lateDays ?? 0;
  return { week, due, late, appetite: wave.appetiteDays ?? null, cutFirst: wave.cutFirst ?? [],
    deadline: week === null ? null : due ? tr("week {0} · due {1}", "неделя {0} · до {1}", week, shortDate(due)) : tr("week {0}", "неделя {0}", week),
    deadlineTitle: week === null ? "" : due ? tr("Wave due at the end of release week {0}, {1}", "Срок волны: конец недели {0} релиза, {1}", week, fullDate(due)) : tr("Wave due in release week {0}; no release start date", "Срок волны: неделя {0} релиза; дата старта релиза не задана", week),
    lateWord: tr("{0} days late", "опаздывает на {0} дн.", late),
    lateTitle: due ? tr("Due {0}; the open wave is {1} days late", "Срок {0} прошёл, волна не закрыта: {1} дн.", fullDate(due), late) : "" };
}
function LateChip({ timing }: { timing: ReturnType<typeof waveTiming> }) {
  return timing.late > 0 ? <span className="pb-chip" data-tone="blocked" title={timing.lateTitle}><Icon name="triangle-alert" />{timing.lateWord}</span> : null;
}
const shortEpicId = (id: string) => id.match(/^EP-\d+/)?.[0] ?? id;

function WaveCard({ wave, projectId, hostId, rootPath, sessions, onCopy, current = false }: { wave: PlanWave; projectId: string; hostId: string; rootPath: string; sessions: WaveSession[]; onCopy: (id: string) => void; current?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [selectedEpicId, setSelectedEpicId] = useState<string | null>(null);
  const [panelError, setPanelError] = useState(false);
  const panel = experimental_useAppPanel();
  const selectedEpic = wave.epics.find((epic) => epic.id === selectedEpicId);
  const mark = waveMark(wave);
  const shortId = shortWaveId(wave.id);

  const distKey = (epic: PlanEpic) => epicWaitsForHuman(epic) ? "human" : epicKey(epic);
  const counts = new Map<string, number>();
  for (const epic of wave.epics) counts.set(distKey(epic), (counts.get(distKey(epic)) ?? 0) + 1);
  const distOrder = ["done", "in_progress", "warning", "blocked", "human", "pending", "other"];
  const distMark = (key: string) => key === "human" ? HUMAN_MARK : EPIC_STATUS[key];
  const gateTracks = Object.keys(CUTOFF_NAMES);
  const closedGates = gateTracks.filter((track) => isGateClosed(wave.cutoff[track])).length;
  const demo = demoMark(wave.demo);
  const timing = waveTiming(wave);
  const blockedByHuman = wave.status === "заблокирована" && wave.humanBlocked > 0;
  const toggleExpanded = () => setExpanded(!expanded);
  const openSessions = (sessionId?: string) => setPanelError(!openFixedTab(panel, { surface: { kind: "current" }, tab: waveSessionTab,
    target: { projectId, waveId: wave.id, summary: wave.summary, ...(sessionId === undefined ? {} : { sessionId }) } }));
  return <li><article className="pb-wave" data-wash={mark.tone} data-status={wave.status} data-current={current || undefined} aria-label={tr("Wave {0}", "Волна {0}", shortId)}>
    <div className="pb-wave__head">
      <button type="button" className="pb-btn pb-btn--ghost pb-btn--icon pb-wave__toggle" aria-expanded={expanded} aria-label={tr("{0} wave {1}", "{0} волну {1}", expanded ? tr("Collapse", "Свернуть") : tr("Expand", "Развернуть"), shortId)} onClick={toggleExpanded}><Icon name="chevron-right" /></button>
      <CopyIdButton id={shortId} onCopy={onCopy} className="pb-wave__id" />
      <StatusMarkView mark={mark} className="pb-chip" title={tr("Wave status: {0}{1}", "Статус волны: {0}{1}", displayProjectionStatus(wave.status), blockedByHuman ? tr(". No work available; epics need a human decision", ". Нет доступной работы; эпики ждут человека") : "")} />
      <span className="pb-meta">{wave.release}</span>
      <span className="pb-wave__acts">
        <SessionIcons sessions={sessions} of={tr("for wave {0}", "волны {0}", shortId)} openSessions={openSessions} />
        <button type="button" className="pb-btn pb-btn--ghost pb-btn--icon" aria-label={tr("Sessions and agent for wave {0}", "Сессии и агент для волны {0}", shortId)} title={tr("Sessions and agent", "Сессии и агент")} onClick={() => openSessions()}><Icon name="sparkles" /></button>
        <IconFileLink projectId={projectId} hostId={hostId} rootPath={rootPath} path={wave.path} line={1} title={`${wave.id} · ${wave.summary}`} planRef={{ kind: "wave", id: wave.id }} label={tr("Open wave {0} in source", "Открыть волну {0} в файле", shortId)} />
      </span>
    </div>
    {panelError && <p role="alert" className="pb-banner pb-banner--quiet" style={{ paddingLeft: 40 }}><Icon name="triangle-alert" />{tr("Could not open the side panel.", "Не удалось открыть боковую панель.")}</p>}
    <button type="button" className="pb-wave__title" aria-expanded={expanded} onClick={toggleExpanded}>{wave.summary}</button>
    <div className="pb-facts">
      <span><b>{wave.total}</b> {pluralWord(wave.total, W.epic)}{wave.archived > 0 ? tr(" · {0} archived", " · {0} в архиве", wave.archived) : ""}</span>
      {wave.humanBlocked > 0 && wave.actionable > 0 && <>
        <span>{tr("available", "доступно")} <b>{wave.actionable}</b></span>
        <StatusMarkView mark={HUMAN_MARK} word={tr("need a human decision", "ждут человека")}><b>&nbsp;{wave.humanBlocked}</b></StatusMarkView>
      </>}
      {wave.waitingFor.length > 0 && <span className="pb-stat"><Icon name="git-branch" />{tr("after", "после")} {wave.waitingFor.map(shortWaveId).join(", ")}</span>}
      {timing.deadline && <span className="pb-stat" data-tone={timing.late > 0 ? "blocked" : "idle"} title={timing.deadlineTitle}><Icon name="calendar-clock" />{timing.deadline}</span>}
      <LateChip timing={timing} />
      <span className="pb-stat" data-tone={closedGates === gateTracks.length ? "done" : "idle"} title={tr("Wave checks: {0} of {1} closed", "Отсечки волны: закрыто {0} из {1}", closedGates, gateTracks.length)}><Icon name="list-checks" />{tr("Checks", "Отсечки")}<b>&nbsp;{closedGates} {tr("of", "из")} {gateTracks.length}</b></span>
      <StatusMarkView mark={{ ...demo, icon: wave.demo === "passed" ? "check" : "presentation" }} word={tr("Demo {0}", "Демонстрация {0}", demo.word)} />
    </div>
    <div className="pb-wave__body">
      {wave.epics.length === 0 ? <p className="pb-banner pb-banner--quiet"><Icon name="circle-dashed" />{tr("No epics yet.", "Эпиков пока нет.")}</p> : <>
        <div className="pb-tiles" role="group" aria-label={tr("Epics in wave {0}", "Эпики волны {0}", shortId)}>
          {wave.epics.map((epic) => {
            const epicStatus = epicMark(epic);
            const selected = selectedEpicId === epic.id && expanded;
            const why = epic.displayStatus === "blocked" && epic.displayStatus !== epic.status ? tr(" by remaining tasks", " по оставшимся задачам") : epic.displayStatus === "warning" ? tr(": a decision is needed, and other work is available", ": есть ожидание человека и доступная работа") : "";
            return <button key={epic.id} type="button" className="pb-tile" data-tone={epicStatus.tone} aria-pressed={selected} data-archived={epic.archived || undefined}
              aria-label={tr("Open epic {0}: {1}{2}. {3}{4}", "Открыть эпик {0}: {1}{2}. {3}{4}", epic.id, epicStatus.word, why, epic.summary, epic.archived ? tr(". Archived", ". В архиве") : "")}
              title={`${epic.id} · ${epicStatus.letter} · ${epicStatus.word} · ${epic.summary}`}
              onClick={() => { setSelectedEpicId(epic.id); setExpanded(true); }}>
              <Icon name={epicStatus.icon} />{shortEpicId(epic.id)}{epic.archived && <Icon name="archive" className="pb-tile__arch" />}
            </button>;
          })}
        </div>
        <p className="pb-dist" aria-label={tr("Epics by status", "Эпики по статусам")}>
          {distOrder.filter((key) => counts.get(key)).map((key) => <StatusMarkView key={key} mark={distMark(key)}><b>&nbsp;{counts.get(key)}</b></StatusMarkView>)}
        </p>
      </>}
    </div>
    {expanded && <div className="pb-wave__more">
      <div className="pb-gate" role="group" aria-label={tr("Wave gate {0}", "Гейт волны {0}", shortId)}>
        <span className="pb-gate__label">{tr("Gate", "Гейт")}</span>
        <StatusMarkView mark={demo} word={tr("Demo", "Демонстрация")} title={tr("Demo: {0}", "Демонстрация: {0}", demo.word)}><span className="pb-sr">: {demo.word}</span></StatusMarkView>
        {gateTracks.map((track) => {
          const state = cutoffMark(wave.cutoff[track]);
          return <StatusMarkView key={track} mark={state} word={CUTOFF_NAMES[track]} title={`${CUTOFF_NAMES[track]}: ${state.word}`}><span className="pb-sr">: {state.word}</span></StatusMarkView>;
        })}
      </div>
      {(timing.week !== null || timing.appetite !== null) && <div className="pb-gate" role="group" aria-label={tr("Wave timing {0}", "Сроки волны {0}", shortId)}>
        <span className="pb-gate__label">{tr("Timing", "Сроки")}</span>
        {timing.week !== null && <span className="pb-stat" data-tone={timing.late > 0 ? "blocked" : "idle"} title={timing.deadlineTitle}><Icon name="calendar-clock" /> {tr("week", "неделя")} {timing.week}{timing.due ? tr(" · due {0}", " · срок {0}", fullDate(timing.due)) : tr(" · no release start date", " · дата старта релиза не задана")}</span>}
        <LateChip timing={timing} />
        {timing.appetite !== null && <span className="pb-stat" data-tone="idle" title={tr("Wave budget in working days", "Бюджет волны в рабочих днях")}><Icon name="hourglass" />{tr("budget", "бюджет")} {timing.appetite} {tr("days", "дн.")}</span>}
      </div>}
      {timing.cutFirst.length > 0 && <div className="pb-cut" role="group" aria-label={tr("Cut first in wave {0}", "Режем первым в волне {0}", shortId)}>
        <span className="pb-gate__label"><Icon name="scissors" />{tr("Cut first", "Режем первым")}</span>
        <ol className="pb-cut__list">{timing.cutFirst.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ol>
      </div>}
      {selectedEpic && <EpicDetails epic={selectedEpic} projectId={projectId} hostId={hostId} rootPath={rootPath} onCopy={onCopy} />}
    </div>}
  </article></li>;
}

function WaveArchive({ waves, children }: { waves: PlanWave[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <section className="pb-archive" aria-label={tr("Wave archive", "Архив волн")}>
    <button type="button" className="pb-archive__head" aria-expanded={open} aria-controls="plan-wave-archive" onClick={() => setOpen(!open)}>
      <Icon name="archive" />
      <span className="pb-grow"><b>{tr("Wave archive", "Архив волн")}</b> <span className="pb-meta">{tr("accepted, all epics archived", "приняты, все эпики в архиве")}</span></span>
      <span className="pb-count">{waves.length}</span>
      <Icon name="chevron-right" className="pb-archive__chev" />
    </button>
    {open && <div className="pb-archive__body" id="plan-wave-archive"><ul className="pb-waves">{children}</ul></div>}
  </section>;
}

function PlanLegend() {
  const group = (title: string, children: ReactNode) => <div className="pb-legend__group"><div className="pb-legend__title">{title}</div><div className="pb-legend__items">{children}</div></div>;
  return <div className="pb-legend" data-plan-legend="">
    {group(tr("Epics and tasks: tile and epic colors show status", "Эпики и задачи: фон плитки и эпика — статус"), <>
      {EPIC_ORDER.map((key) => <span key={key} className="pb-chip" data-tone={EPIC_STATUS[key].tone}><Icon name={EPIC_STATUS[key].icon} /><span className="pb-legend__key">{EPIC_STATUS[key].letter}</span>{EPIC_STATUS[key].word}</span>)}
      <span className="pb-chip" data-tone={HUMAN_MARK.tone}><Icon name={HUMAN_MARK.icon} /><span className="pb-legend__key">B</span>{HUMAN_MARK.word}</span>
      <span className="pb-stat" data-tone="idle"><Icon name={TASK_STATUS.cancelled.icon} />{tr("Task cancelled", "Задача отменена")}</span>
    </>)}
    {group(tr("Waves: card colors show status", "Волны: фон карточки — статус"), WAVE_LEGEND.map((mark) => <StatusMarkView key={mark.word + mark.icon} mark={mark} className="pb-chip" />))}
    {group(tr("Wave timing", "Сроки волны"), <>
      <span className="pb-stat" data-tone="idle"><Icon name="calendar-clock" />{tr("week N · due date based on release start", "неделя N · до ДД.ММ — срок от старта релиза")}</span>
      <span className="pb-chip" data-tone="blocked"><Icon name="triangle-alert" />{tr("N days late", "опаздывает на N дн.")}</span>
      <span className="pb-stat" data-tone="idle"><Icon name="hourglass" />{tr("budget N days", "бюджет N дн.")}</span>
    </>)}
        {group(tr("Checks and demo", "Отсечки и демонстрация"), ["passed", "waived", "findings_open", "pending"].map((state) => <StatusMarkView key={state} mark={cutoffMark(state)} />))}
    {group(tr("Sessions: agent icon and status mark", "Сессии: значок — агент, знак в углу — состояние"), SESSION_ORDER.map((state) => <span key={state} className="pb-stat">
      <span className="pb-sess__chip" data-state={state} style={{ width: 20, height: 20, cursor: "default" }}><Icon name="bot" size={14} /></span>{SESSION_STATES[state].word}</span>))}
  </div>;
}

function StatusMarkView({ mark, word, title, className = "pb-stat", children }: { mark: StatusMark; word?: string; title?: string; className?: string; children?: ReactNode }) {
  return <span className={className} data-tone={mark.tone} title={title}><Icon name={mark.icon} />{word ?? mark.word}{children}</span>;
}

type SessionsList = { key: string; sessions: WaveSession[]; at: number };
type ActionError = { message: string; retry?: () => void };

function WaveSessionsTab() {
  const targetState = experimental_useFixedTabTarget(waveSessionTab);
  const target = targetState?.target;
  const projectId = target?.projectId ?? "";
  const waveId = target?.waveId ?? "";
  const rpc = useRpc<typeof rpcContract>();
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const key = `${projectId}:${waveId}`;
  // The sessions are kept with the wave they belong to: until the first answer for this wave the panel shows a

  const [list, setList] = useState<SessionsList | null>(null);
  const [listError, setListError] = useState<{ key: string; message: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [showAttach, setShowAttach] = useState(false);
  const [candidates, setCandidates] = useState<{ id: string; title: string; archived: boolean }[]>([]);
  const [candidateId, setCandidateId] = useState("");
  const [candidateQuery, setCandidateQuery] = useState("");
  const [actionError, setActionError] = useState<ActionError | null>(null);
  const targetKeyRef = useRef("");
  targetKeyRef.current = key;
  const loaded = list !== null && list.key === key;
  const sessions = list !== null && list.key === key ? list.sessions : [];
  const listErrorHere = listError?.key === key ? listError : null;

  const refreshSessions = useCallback(async () => {
    if (!projectId || !waveId) return;
    const requestedKey = `${projectId}:${waveId}`;
    try {
      const result = await rpc.call("wave_sessions_list", { projectId, waveId });
      if (targetKeyRef.current !== requestedKey) return;
      setList({ key: requestedKey, sessions: result.sessions, at: Date.now() });
      setSelectedId((previous) => result.sessions.some((session) => session.id === previous) ? previous : result.sessions[0]?.id ?? null);
      setListError(null);
    } catch (cause) {
      if (targetKeyRef.current === requestedKey) setListError({ key: requestedKey, message: errorText(cause) });
      throw cause;
    }
  }, [rpc, projectId, waveId]);

  useEffect(() => {
    setSelectedId(null);
    setShowNew(false);
    setShowAttach(false);
    setActionError(null);
    refreshSessions().catch(() => undefined);
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") refreshSessions().catch(() => undefined); }, 15_000);
    return () => window.clearInterval(timer);
  }, [refreshSessions]);

  useEffect(() => {
    if (!target?.sessionId) return;
    setSelectedId(target.sessionId);
    setShowNew(false);
  }, [target?.sessionId]);

  const refreshCommand = useCommand(() => refreshSessions().catch(() => undefined));
  const pickCommand = useCommand(async (): Promise<void> => {
    setActionError(null);
    try {
      const [active, archived] = await Promise.all([
        sdk.threads.list({ projectId, archived: false, limit: 100 }),
        sdk.threads.list({ projectId, archived: true, limit: 100 }),
      ]);
      const found = [...active, ...archived];
      setCandidates(found.filter((thread) => thread.visibility !== "hidden" && thread.deletedAt === null && !sessions.some((session) => session.id === thread.id))
        .map((thread) => ({ id: thread.id, title: thread.title ?? thread.titleFallback ?? thread.id, archived: thread.archivedAt !== null })));
      setCandidateId("");
      setCandidateQuery("");
      setShowAttach(true);
    } catch (cause) { setActionError({ message: tr("Could not load project sessions: {0}", "Не удалось загрузить сессии проекта: {0}", errorText(cause)), retry: () => void pickCommand.start() }); }
  });
  const attachCommand = useCommand(async (_signal: AbortSignal, threadId: string): Promise<void> => {
    setActionError(null);
    try { await rpc.call("wave_session_attach", { projectId, waveId, threadId }); }
    catch (cause) { setActionError({ message: tr("Could not attach session: {0}", "Не удалось связать сессию: {0}", errorText(cause)), retry: () => void attachCommand.start(threadId) }); return; }
    await refreshSessions().catch(() => undefined);
    notifySessionsChanged(projectId);
    setSelectedId(threadId);
    setShowNew(false);
    setShowAttach(false);
    setCandidateId("");
    setCandidateQuery("");
  });
  const detachCommand = useCommand(async (_signal: AbortSignal, threadId: string): Promise<void> => {
    setActionError(null);
    try { await rpc.call("wave_session_detach", { projectId, waveId, threadId }); }
    catch (cause) { setActionError({ message: tr("Could not detach session: {0}", "Не удалось отвязать сессию: {0}", errorText(cause)), retry: () => void detachCommand.start(threadId) }); return; }
    setSelectedId((current) => current === threadId ? null : current);
    await refreshSessions().catch(() => undefined);
    notifySessionsChanged(projectId);
  });

  if (!target) return <div className="pb-panel" data-pb=""><div className="pb-empty" role="status"><Icon name="sparkles" /><b>{tr("Sessions", "Сессии")}</b><span>{tr("Open sessions using the button", "Откройте сессии кнопкой")} <Icon name="sparkles" size={14} /> {tr("in the Plan header or on a wave card.", "в шапке «Плана» или на карточке волны.")}</span></div></div>;

  const copy = parsePlanScope(waveId);
  const shortId = copy ? tr("Plan", "План") : waveId.match(/^W-\d+[a-z]*/)?.[0] ?? waveId;
  const of = copy ? tr("plan", "плана") : tr("wave", "волны");
  const terms = candidateQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shownCandidates = candidates.filter((item) => terms.every((term) => item.title.toLowerCase().includes(term)));
  const attachChosen = () => { if (candidateId && !attachCommand.state.running) void attachCommand.start(candidateId); };
  const closeAttach = () => { setShowAttach(false); setCandidateId(""); setCandidateQuery(""); };

  return <div className="pb-panel" data-pb="">
    <div className="pb-panel__head" data-fb-seam-busy={refreshCommand.state.busy || undefined}>
      <div className="pb-panel__row">
        <span className="pb-id" style={{ cursor: "default" }}>{shortId}</span><span className="pb-meta">{tr("Sessions", "Сессии")}</span>
        <span className="pb-grow" />
        <span className="pb-count" aria-label={loaded ? tr("Sessions: {0}", "Сессий: {0}", sessions.length) : tr("Loading session count", "Загружаю число сессий")}>{loaded ? sessions.length : "…"}</span>
      </div>
      <h2 className="pb-panel__title" title={target.summary}>{target.summary}</h2>
      <div className="pb-panel__acts">
        <button type="button" className="pb-btn pb-btn--primary pb-btn--sm" aria-pressed={showNew} onClick={() => { setShowNew(true); closeAttach(); }}><Icon name="sparkles" />{tr("Start an agent", "Запустить агента")}</button>
        <button type="button" {...busyProps(pickCommand.state)} aria-expanded={showAttach} className="pb-btn pb-btn--sm" onClick={() => void pickCommand.start()}><BusyIcon size={14}><Icon name="link" size={14} /></BusyIcon>{tr("Attach a session", "Привязать сессию")}</button>
        <span className="pb-grow" />
        {loaded && listErrorHere && list && <span className="inline-flex items-center gap-1.5" data-plan-stale=""><StaleNote at={list.at} reason={listErrorHere.message} /><button type="button" className="fb-btn" onClick={() => void refreshCommand.start()}>{tr("Retry", "Повторить")}</button></span>}
        <button type="button" {...busyProps(refreshCommand.state)} className="pb-btn pb-btn--ghost pb-btn--sm pb-btn--icon" aria-label={tr("Refresh sessions for {0}", "Обновить сессии {0}", of)} title={tr("Refresh", "Обновить")} onClick={() => void refreshCommand.start()}><BusyIcon size={14}><Icon name="refresh-cw" size={14} /></BusyIcon></button>
      </div>
      {actionError && <InlineError onRetry={actionError.retry}>{actionError.message}</InlineError>}
    </div>
    {showAttach && <div className="pb-panel__band" style={{ padding: 0 }} data-plan-attach="">
      <div className="pb-pop" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); closeAttach(); } }}>
        <label className="pb-field pb-field--bare"><Icon name="search" />
          <input autoFocus value={candidateQuery} placeholder={tr("Find a project session", "Найти сессию проекта")} aria-label={tr("Search project sessions", "Поиск сессии проекта")} aria-controls="plan-attach-list"
            onChange={(event) => { setCandidateQuery(event.target.value); setCandidateId(""); }}
            onKeyDown={(event) => {
              const index = shownCandidates.findIndex((item) => item.id === candidateId);
              if (event.key === "ArrowDown") { event.preventDefault(); setCandidateId(shownCandidates[Math.min(index + 1, shownCandidates.length - 1)]?.id ?? ""); }
              else if (event.key === "ArrowUp") { event.preventDefault(); setCandidateId(shownCandidates[Math.max(index - 1, 0)]?.id ?? ""); }
              else if (event.key === "Enter") { event.preventDefault(); attachChosen(); }
            }} />
        </label>
        <ul id="plan-attach-list" role="listbox" aria-label={tr("Project sessions", "Сессии проекта")} className="pb-pop__list" style={{ maxHeight: "9rem" }}>
          {shownCandidates.map((item) => <li key={item.id} role="option" aria-selected={item.id === candidateId} data-active={item.id === candidateId} className="pb-option"
            onClick={() => setCandidateId(item.id)} onDoubleClick={() => { setCandidateId(item.id); void attachCommand.start(item.id); }}
            data-fb-row-busy={attachCommand.state.busy && item.id === candidateId ? "" : undefined}>
            <Icon name={item.archived ? "archive" : "message-square"} />
            <span className="pb-option__body"><span className="pb-option__name">{item.title}</span>{item.archived && <span className="pb-option__detail">{tr("archived", "в архиве")}</span>}</span>
            {item.id === candidateId && <Icon name="check" className="pb-option__mark" />}
          </li>)}
          {!shownCandidates.length && <li className="pb-note">{candidates.length ? tr("No matches. Try a different query.", "Ничего не найдено — измените запрос.") : tr("No other sessions for this project.", "Других сессий в проекте нет.")}</li>}
        </ul>
        <div className="pb-bar" style={{ borderBottom: 0, borderTop: "1px solid var(--pb-hairline)" }}>
          <span className="pb-meta pb-grow">{tr("Choose a session to attach to", "Выберите сессию — она будет связана с")} {copy ? tr("the plan for this checkout", "планом этой копии") : shortId}{tr("; the plan is unchanged.", "; план не меняется.")}</span>
          <button type="button" className="pb-btn pb-btn--ghost pb-btn--sm" onClick={closeAttach}>{tr("Cancel", "Отмена")}</button>
          <button type="button" {...busyProps(attachCommand.state)} aria-disabled={!candidateId || attachCommand.state.running || undefined} className="pb-btn pb-btn--sm" onClick={attachChosen}><span>{tr("Attach", "Связать")}</span><BusyOverlay size={14} /></button>
        </div>
      </div>
    </div>}
    {sessions.length > 0 && <ul className="pb-list" aria-label={copy ? tr("Sessions for this plan", "Сессии этого плана") : tr("Sessions for this wave", "Сессии этой волны")}>
      {sessions.map((session) => {
        const presentation = sessionStatus(session);
        const state = SESSION_STATES[presentation.state];
        const current = selectedId === session.id && !showNew;
        return <li key={session.id}><button type="button" className="pb-row" aria-current={current ? "true" : undefined} title={`${providerName(session.providerId)} · ${presentation.label} · ${session.title}`}
          onClick={() => { setSelectedId(session.id); setShowNew(false); }}>
          <ProviderIcon providerKind="agent" provider={session.provider} aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="pb-row__name">{session.title}</span>
          <span className="pb-stat"><span className="pb-dot" data-tone={state.tone ?? undefined} data-ring={presentation.state === "host" || presentation.state === "transition" || undefined} style={state.tone ? undefined : { visibility: "hidden" }} />{presentation.label}</span>
        </button></li>;
      })}
    </ul>}
    <div className="min-h-0 flex-1">
      {showNew ? <div className="flex h-full min-h-0 flex-col" style={{ padding: 12 }}>
        <div className="pb-panel__row" style={{ marginBottom: 8 }}><span className="pb-meta pb-grow">{tr("New session for", "Новая сессия для")} {copy ? tr("plan", "плана") : shortId}</span><button type="button" className="pb-btn pb-btn--ghost pb-btn--sm" onClick={() => setShowNew(false)}><Icon name="x" />{tr("Cancel", "Отмена")}</button></div>
        <NewThreadComposer key={`${projectId}:${waveId}`} defaultProjectId={projectId} draftKey={`plan-board:${projectId}:${waveId}`}
          defaultEnvironment={copy ? { type: "host", hostId: copy.hostId, workspace: { type: "unmanaged", path: null } } : undefined}
          initialPrompt={copy
            ? tr("Work on the project plan ({0}) at {1}. Read plan/README.md and the current waves, identify the next step, and start work.", "Работаем по плану проекта ({0}), каталог плана {1}. Прочитай plan/README.md и текущие волны, определи следующий шаг и начни работу.", target.summary, copy.rootPath)
            : tr("Work on wave {0}: {1}. Read the wave plan and related epics, identify an available task, and start work.", "Работаем по волне {0}: {1}. Прочитай план волны и связанные эпики, определи доступную задачу и начни работу.", waveId, target.summary)}
          placeholder={tr("Agent task for {0}", "Задача агента для {0}", copy ? tr("plan", "плана") : shortId)} className="min-h-0 flex-1" onSubmit={async (request) => {
            if (request.projectId !== projectId) throw new Error(copy ? tr("Select this plan's project in the agent launch form.", "Для этого плана выберите его проект в форме запуска.") : tr("Select this wave's project in the agent launch form.", "Для этой волны выберите её проект в форме запуска."));
            const thread = await sdk.threads.spawn({ ...request, title: copy ? target.summary : `${shortId} · ${target.summary}`, pluginMetadata: { projectId, waveId } });
            setSelectedId(thread.id);
            setShowNew(false);
            try { await rpc.call("wave_session_attach", { projectId, waveId, threadId: thread.id }); await refreshSessions().catch(() => undefined); notifySessionsChanged(projectId); }
            catch (cause) { setActionError({ message: tr("Session {0} was created, but could not be attached: {1}", "Сессия создана ({0}), но привязка не завершилась: {1}", thread.id, errorText(cause)), retry: () => void attachCommand.start(thread.id) }); }
          }} />
      </div> : selectedId ? <div className="flex h-full min-h-0 flex-col">
        <div className="pb-bar">
          <button type="button" className="pb-btn pb-btn--ghost pb-btn--sm" onClick={() => navigate.toThread(selectedId)}><Icon name="square-arrow-out-up-right" />{tr("Open full session", "Открыть сессию целиком")}</button>
          <span className="pb-grow" />
          <button type="button" {...busyProps(detachCommand.state)} className="pb-btn pb-btn--ghost pb-btn--sm" onClick={() => void detachCommand.start(selectedId)}><BusyIcon size={14}><Icon name="unlink" size={14} /></BusyIcon>{tr("Detach", "Отвязать")}</button>
        </div>
        <ThreadChat threadId={selectedId} variant="compact" layout="contained" className="min-h-0 flex-1" />
      </div> : !loaded ? (listErrorHere
        ? <div style={{ padding: 12 }}><InlineError onRetry={() => void refreshCommand.start()}>{tr("Could not load sessions", "Не удалось загрузить сессии")} {of}: {listErrorHere.message}</InlineError></div>
        : <div style={{ padding: 8 }} data-plan-sessions-skeleton=""><Skeleton widths={[82, 64, 74]} label={tr("Loading sessions for {0}…", "Загружаю сессии {0}…", of)} /></div>)
      : <div className="pb-empty" role="status"><Icon name="message-square" /><b>{tr("There are", "У")} {copy ? tr("plan", "плана") : tr("wave", "волны")} {tr("no sessions yet", "пока нет сессий")}</b><span>{tr("Start an agent or attach an existing project session.", "Запустите агента или привяжите существующую сессию проекта.")}</span></div>}
    </div>
  </div>;
}

type PlanFile = { path: string; absolutePath: string; hostId: string; content: string };
/**
 * Where a tab whose file moved reads from now (EP-035-T03): kept per target for the app session, so switching tabs
 * and back does not search again. `from` — the path the tab was opened with; `hops` stops a chase of a path that keeps
 * moving.
 */
type Relocation = { path: string; line: number; title: string; from: string; hops: number };
const relocations = new Map<string, Relocation>();
/**
 * The file of the shown object is not there: `locating` — looking the object up in the plan; `gone` — the plan has no
 * such object; `unknown` — an older tab gives no id to look for; `failed` — the lookup itself failed (worth a retry);
 * `elsewhere` — the file is there but the object is not in it, nor anywhere in the plan.
 */
type Lookup = { key: string; phase: "locating" | "gone" | "unknown" | "failed" | "elsewhere"; missingPath: string; ref: PlanRef | null; message?: string };
const MAX_HOPS = 4;

/** The plugin's own file tab: one plan YAML with the chosen block highlighted and scrolled into view. */
function PlanFileTab() {
  const targetState = experimental_useFixedTabTarget(planFileTab);
  const target = targetState?.target;
  const sequence = targetState?.sequence ?? 0;
  const rpc = useRpc<typeof rpcContract>();
  // The text is kept with the file it was read for: on a switch A → B the text of A stays dimmed and marked as the
  // previous file until B arrives — never shown as B under B's title and highlight (W-06b, D13).
  const [file, setFile] = useState<{ key: string; line: number; data: PlanFile; at: number } | null>(null);
  const [fileError, setFileError] = useState<{ key: string; message: string } | null>(null);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const [poll, setPoll] = useState(0);
  const [, setMoved] = useState(0);
  const projectId = target?.projectId ?? "";
  const identity = target ? JSON.stringify([projectId, target.path, target.line, target.title, target.ref?.id ?? ""]) : "";
  const relocation = identity ? relocations.get(identity) ?? null : null;
  const path = relocation?.path ?? target?.path ?? "";
  const baseLine = relocation?.line ?? target?.line ?? 1;
  const title = relocation?.title ?? target?.title ?? "";
  const key = `${projectId}\0${path}`;
  // The text of each path last read: an older target without an id is read back from the line it pointed at.
  const contents = useRef(new Map<string, string>());
  const planRef = target ? refFromTarget(target, contents.current.get(`${projectId}\0${target.path}`)) : null;
  const lookupPhase = lookup?.key === key ? lookup.phase : null;
  const live = useRef({ target, identity, relocation, path, planRef, projectId, rpc, lookupPhase });
  live.current = { target, identity, relocation, path, planRef, projectId, rpc, lookupPhase };
  const lineRef = useRef(1);
  lineRef.current = baseLine;
  const silent = useRef(false);
  const lookupToken = useRef(0);

  /** Opens the object at its new place, or says it is gone (EP-035-T03). `fileGone` — its file could not be read. */
  const follow = useCallback((location: PlanLocation | null, lookupKey: string, missingPath: string, ref: PlanRef, fileGone: boolean) => {
    const { identity: id, target: current, relocation: previous } = live.current;
    if (!current || !id) return;
    if (location && location.path !== missingPath) {
      const hops = (previous?.hops ?? 0) + 1;
      if (hops > MAX_HOPS) { setLookup({ key: lookupKey, phase: "failed", missingPath, ref, message: tr("the file path is changing too often", "путь к файлу меняется слишком часто") }); return; }
      if (location.path === current.path) relocations.delete(id);
      else relocations.set(id, { path: location.path, line: location.line, title: location.title, from: current.path, hops });
      setLookup(null);
      setMoved((count) => count + 1);
    } else if (location) {
      // The plan places the object at this very path: present again (a checkout in progress) or not readable yet.
      setLookup(fileGone ? { key: lookupKey, phase: "failed", missingPath, ref, message: tr("the plan references this file, but it could not be read", "план указывает на этот файл, но прочитать его не удалось") } : null);
    } else setLookup({ key: lookupKey, phase: fileGone ? "gone" : "elsewhere", missingPath, ref });
  }, []);

  const locateNow = useCallback(async (lookupKey: string, missingPath: string, fileGone: boolean) => {
    const { planRef: ref, projectId: pid, rpc: client } = live.current;
    const token = ++lookupToken.current;
    if (!ref) { if (fileGone) setLookup({ key: lookupKey, phase: "unknown", missingPath, ref: null }); return; }
    if (fileGone) setLookup({ key: lookupKey, phase: "locating", missingPath, ref });
    try {
      const { location } = await client.call("plan_locate", { projectId: pid, ref, missingPath });
      if (token === lookupToken.current && live.current.path === missingPath) follow(location, lookupKey, missingPath, ref, fileGone);
    } catch (cause) {
      if (token === lookupToken.current && fileGone) setLookup({ key: lookupKey, phase: "failed", missingPath, ref, message: errorText(cause) });
    }
  }, [follow]);

  useEffect(() => {
    if (!projectId || !path) { setFile(null); setFileError(null); setLookup(null); setLoading(false); return; }
    let cancelled = false;
    const requestedKey = `${projectId}\0${path}`;
    const quiet = silent.current;
    silent.current = false;
    if (!quiet) setLoading(true);
    rpc.call("plan_read_file", { projectId, path }).then((result) => {
      if (cancelled) return;
      if (result.status === "missing") { setFileError(null); void locateNow(requestedKey, path, true); return; }
      const { status: _status, ...data } = result;
      contents.current.set(requestedKey, data.content);
      const at = Date.now();
      // A poll that finds the same text keeps the shown one (no re-render of the code view, the scroll stays).
      setFile((previous) => previous && previous.key === requestedKey && previous.data.content === data.content
        ? { ...previous, at } : { key: requestedKey, line: lineRef.current, data, at });
      setFileError(null);
      // The object left this file (moved to another epic, removed): look for it, the text stays.
      const ref = live.current.planRef;
      const inFile = !ref || lineInContent(data.content, ref) !== null;
      setLookup((current) => current?.key !== requestedKey || (!inFile && current.phase === "elsewhere") ? current : null);
      if (!inFile) void locateNow(requestedKey, path, false);
    }, (cause: unknown) => {
      if (cancelled) return;
      const message = errorText(cause);
      // A host that reports a missing file as an HTTP 404 is handled the same way.
      if (classifyReadFailure(message) === "missing") { setFileError(null); void locateNow(requestedKey, path, true); return; }
      setFileError({ key: requestedKey, message });
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [rpc, projectId, path, sequence, retry, poll, locateNow]);

  // While the tab is open the file is read again every 30 s (a hidden window does not poll): a wave or an epic moved
  // meanwhile is followed to its new place; the board's own polls (each 30 s) are followed at once through the event.
  const pollable = !!target && lookupPhase !== "gone" && lookupPhase !== "unknown" && lookupPhase !== "locating";
  useEffect(() => {
    if (!pollable) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      silent.current = true;
      setPoll((count) => count + 1);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [pollable, key]);
  useEffect(() => {
    const onPlan = (event: Event) => {
      const detail = (event as CustomEvent<PlanLoadedDetail>).detail;
      const { target: current, projectId: pid, planRef: ref, path: shownPath, lookupPhase: phase } = live.current;
      if (!current || !ref || detail?.projectId !== pid || phase === "locating") return;
      const location = locatePlanObject(detail.plan, ref);
      if (location && location.path !== shownPath) { follow(location, `${pid}\0${shownPath}`, shownPath, ref, false); return; }
      // Same file: read it again only when the plan says something changed (the object left it, its line moved, or it
      // was gone and is back) — the tab's own 30 s poll keeps the text fresh otherwise.

      if (!location && phase !== null) return;
      const text = contents.current.get(`${pid}\0${shownPath}`);
      const changed = !location || phase !== null || text === undefined || lineInContent(text, ref) !== location.line;
      if (changed) { silent.current = true; setPoll((count) => count + 1); }
    };
    window.addEventListener(planLoadedEvent, onPlan);
    return () => window.removeEventListener(planLoadedEvent, onPlan);
  }, [follow]);

  const same = file !== null && file.key === key;
  const contentLine = useMemo(() => same && file && planRef ? lineInContent(file.data.content, planRef) : null,
    [same, file, planRef?.kind, planRef?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const seam = useDelayedFlag(loading);
  if (!target) return <div className="pb-panel" data-pb=""><div className="pb-empty" role="status"><Icon name="file-code" /><b>{tr("Plan file", "Файл плана")}</b><span>{tr("Select a task or the file icon on an epic or wave to see its source here.", "Выберите задачу или нажмите на значок файла у эпика или волны — текст откроется здесь.")}</span></div></div>;
  const errorHere = fileError?.key === key ? fileError : null;
  const lookupHere = lookup?.key === key ? lookup : null;
  const fileGone = lookupHere !== null && lookupHere.phase !== "elsewhere";
  const previous = file !== null && !same && !errorHere && !fileGone;
  const locating = lookupHere?.phase === "locating";
  const shownLine = same ? contentLine ?? baseLine : file?.line ?? 1;
  const highlighted = file && lookupHere?.phase !== "elsewhere" ? { start: shownLine, end: blockEnd(file.data.content, shownLine) } : null;
  const again = () => { setLookup(null); setRetry((count) => count + 1); };
  const showText = file !== null && ((same && (!fileGone || locating)) || previous);
  const skeleton = !showText && !errorHere && (!lookupHere || locating);
  return <div className="pb-panel" data-plan-file-tab="" data-pb="">
    <div className="pb-filehead" data-fb-seam-busy={seam || locating || undefined}>
      <Icon name="file-code" />
      <span className="pb-filehead__title" title={title}>{title}</span>
      <span className="pb-filehead__path">{path}:{same ? shownLine : baseLine}</span>
      {same && file && !fileGone && <FilePreviewLink target={{ kind: "host", hostId: file.data.hostId, path: file.data.absolutePath }} location={{ kind: "line", line: shownLine, column: null }}
        title={tr("Open this file in bb's preview", "Открыть этот файл в штатном превью bb")} className="pb-btn pb-btn--ghost pb-btn--sm"><Icon name="external-link" />{tr("bb preview", "Превью bb")}</FilePreviewLink>}
      {same && errorHere && file && <span className="inline-flex items-center gap-1.5" data-plan-stale=""><StaleNote at={file.at} reason={errorHere.message} /><button type="button" className="fb-btn" onClick={again}>{tr("Retry", "Повторить")}</button></span>}
    </div>
    {relocation && relocation.path !== relocation.from && !fileGone && <p role="status" className="pb-fileband" data-plan-file-moved="" title={tr("Previously: {0}", "Было: {0}", relocation.from)}>
      <Icon name="folder-input" />{tr("Moved:", "Перенесено:")} <code>{relocation.path}</code>
    </p>}
    {locating && lookupHere && <p role="status" className="pb-fileband" data-plan-file-locating="">
      <Icon name="search" />{tr("File", "Файла")} <code>{lookupHere.missingPath}</code> {tr("is missing · looking for", "нет на месте · ищу")} {lookupHere.ref?.id} {tr("in the plan…", "в плане…")} </p>}
    {lookupHere?.phase === "elsewhere" && lookupHere.ref && <p role="status" className="pb-fileband" data-plan-file-gone="">
      <Icon name="file-x" />{goneText(lookupHere.ref)} {tr("— showing the file where", "— показан файл, где")} {lookupHere.ref.kind === "wave" ? tr("it was listed", "она была") : tr("the item appeared", "был объект")}.
    </p>}
    {(lookupHere?.phase === "gone" || lookupHere?.phase === "unknown") && <div style={{ padding: 12 }} data-plan-file-gone="">
      <div role="status" className="pb-banner">
        <Icon name="file-x" />
        {lookupHere.phase === "gone" && lookupHere.ref
          ? <span className="pb-banner__text"><b>{goneText(lookupHere.ref)}</b><br /><span className="pb-meta">{tr("File", "Файла")} <code className="pb-mono">{lookupHere.missingPath}</code> {tr("is missing, and the current plan, including the archive, has no match for", "нет, а в текущем плане, включая архив,")} {lookupHere.ref.id} {tr(". Choose another item on the board.", "не найден. Выберите другой объект на доске.")}</span></span>
          : <span className="pb-banner__text"><b>{tr("File", "Файла")} <code className="pb-mono">{lookupHere.missingPath}</code> {tr("no longer exists", "больше нет")}</b><br /><span className="pb-meta">{tr("This tab does not identify what was open. Reopen a task, epic, or wave from the board.", "По этой вкладке не понять, что в нём было открыто. Откройте задачу, эпик или волну на доске заново.")}</span></span>}
      </div>
    </div>}
    {lookupHere?.phase === "failed" && <div style={{ padding: 12 }}><InlineError onRetry={again}>{tr("File", "Файла")} {lookupHere.missingPath} {tr("is missing and could not locate", "нет на месте, и найти")} {lookupHere.ref?.id ?? tr("the item", "объект")} {tr("in the plan:", "в плане не удалось:")} {lookupHere.message}</InlineError></div>}
    {errorHere && !same && <div style={{ padding: 12 }}><InlineError onRetry={again}>{tr("Could not read", "Не удалось прочитать")} {path}: {errorHere.message}</InlineError></div>}
    {skeleton && <div style={{ padding: 8 }} data-plan-file-skeleton=""><Skeleton widths={[34, 62, 48, 70, 40, 56, 66]} label={locating ? tr("Looking in the plan…", "Ищу в плане…") : tr("Loading file…", "Загружаю файл…")} /></div>}
    {previous && file && <p role="status" className="pb-fileband" data-plan-file-previous=""><Icon name="history" />{tr("Previous file", "Прежний файл")} <code>{file.data.path}</code> {tr("· opening", "· открываю")} <code>{path}</code>…</p>}
    {showText && file && <div className="min-h-0 flex-1 overflow-auto" data-fb-dim={previous || locating || undefined} inert={previous || locating} aria-busy={previous || locating || undefined}>
      <SourceCode content={file.data.content} path={file.data.path} highlightedLines={highlighted} className="min-h-full" />
    </div>}
  </div>;
}

function PlanAgent({ projectId, projectName, hostId, hostName, rootPath }: { projectId: string; projectName: string; hostId: string; hostName: string; rootPath: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const panel = experimental_useAppPanel();
  const scope = planScopeId(hostId, rootPath);
  const [list, setList] = useState<{ scope: string; sessions: WaveSession[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    const load = async () => {
      try {
        const { sessions } = await rpc.call("wave_sessions_list", { projectId, waveId: scope });
        if (current) setList({ scope, sessions });
      } catch { /* the header control is optional: the badges stay as they were */ }
    };
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    const onChanged = (event: Event) => { if ((event as CustomEvent<{ projectId: string }>).detail?.projectId === projectId) void load(); };
    window.addEventListener(sessionsChangedEvent, onChanged);
    return () => { current = false; window.clearInterval(timer); window.removeEventListener(sessionsChangedEvent, onChanged); };
  }, [rpc, projectId, scope]);

  const sessions = list?.scope === scope ? list.sessions : [];
  const summary = tr("Plan · {0} · {1}", "План · {0} · {1}", projectName, hostName);
  const open = (sessionId?: string) => setFailed(!openFixedTab(panel, { surface: { kind: "current" }, tab: waveSessionTab,
    target: { projectId, waveId: scope, summary, ...(sessionId === undefined ? {} : { sessionId }) } }));
  return <span className="pb-agent" data-plan-agent="">
    <button type="button" className="pb-btn pb-btn--ghost pb-btn--icon" aria-label={tr("Sessions and agent for plan {0} on host {1}", "Сессии и агент по плану {0} на машине {1}", projectName, hostName)} title={tr("Plan sessions and agent", "Сессии и агент по плану")} onClick={() => open()}><Icon name="sparkles" /></button>
    <SessionIcons sessions={sessions} of={tr("plan", "плана")} openSessions={open} />
    {failed && <span role="alert" className="pb-meta">{tr("Side panel unavailable", "Боковая панель недоступна")}</span>}
  </span>;
}

type PlanError = { projectId: string; message: string };
type SourceError = { message: string; retry: () => void };

function PlanPage({ subPath = "" }: { subPath?: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const context = useBbContext();
  const navigate = useBbNavigate();
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [projectsState, setProjectsState] = useState<{ loading: boolean; error: string | null }>({ loading: true, error: null });
  const [projectId, setProjectId] = useState<string>("");
  // The last plan read stays on screen: a project switch dims it until the new one arrives (D13), a failed refresh or

  const [planResult, setPlanResult] = useState<PlanResult | null>(null);
  const [resultAt, setResultAt] = useState(0);
  const [planError, setPlanError] = useState<PlanError | null>(null);
  const [pollSlow, setPollSlow] = useState(false);
  const [rootInput, setRootInput] = useState("");
  const rootEdited = useRef(false);
  const [sourceError, setSourceError] = useState<SourceError | null>(null);
  const [showSource, setShowSource] = useState(false);
  // W-08a: copies of the project on bb machines and which one the board reads.
  const [sources, setSources] = useState<{ projectId: string; list: PlanSource[]; chosen: boolean } | null>(null);
  const [sourcesState, setSourcesState] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });
  const [sourceSwitching, setSourceSwitching] = useState(false);
  const [sessionOverview, setSessionOverview] = useState<{ projectId: string; byWave: Record<string, WaveSession[]> } | null>(null);
  const [sessionOverviewError, setSessionOverviewError] = useState(false);

  const [viewChoice, setViewChoice] = useState<ProcessViewId>("portfolio");
  const [processResults, setProcessResults] = useState<ProcessResults>({});
  const [processErrors, setProcessErrors] = useState<Partial<Record<ProcessDataView, PlanError>>>({});

  const [portfolioOrigin, setPortfolioOrigin] = useState<{ projectId: string; projectName: string } | null>(null);

  const copyId = useCallback(async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      toast(tr("Copied: {0}", "Скопировано: {0}", id), { id: "plan-board-copy" });
    } catch (cause) {
      toast.error(tr("Could not copy {0}: {1}", "Не удалось скопировать {0}: {1}", id, errorText(cause)), { id: "plan-board-copy" });
    }
  }, []);

  const loadProjects = useCallback(() => {
    setProjectsState({ loading: true, error: null });
    rpc.call("projects_list").then(({ projects: found }) => {
      setProjects(found);
      setProjectsState({ loading: false, error: null });
      setProjectId((current) => {
        if (current) return current;
        const fromRoute = subPath ? decodeURIComponent(subPath.split("/")[0]) : null;
        const preferred = (fromRoute && found.some((item) => item.id === fromRoute) ? fromRoute : null) ?? context.projectId ?? window.localStorage.getItem("plan-board:project-id");
        return found.find((item) => item.id === preferred)?.id ?? found[0]?.id ?? "";
      });
    }, (cause: unknown) => setProjectsState({ loading: false, error: errorText(cause) }));
  }, [rpc, context.projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { loadProjects(); }, [loadProjects]);

  useEffect(() => {
    const fromRoute = subPath ? decodeURIComponent(subPath.split("/")[0]) : "";
    if (fromRoute && fromRoute !== projectId && projects.some((item) => item.id === fromRoute)) setProjectId(fromRoute);
  }, [subPath, projects]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (projectId) window.localStorage.setItem("plan-board:project-id", projectId);
  }, [projectId]);

  // Only the latest request applies: a late plan of a project switched away from, or of an older poll, never
  // replaces a newer answer (W-06b).
  const requestedProject = useRef(projectId);
  requestedProject.current = projectId;
  const [latest] = useState(createLatest);
  const inFlight = useRef(0);
  const loadPlan = useCallback(async (id: string, fresh = false): Promise<void> => {
    const token = latest.begin();
    inFlight.current += 1;
    try {
      const next = await rpc.call("plan_get", { projectId: id, ...(fresh ? { fresh: true } : {}) });
      if (!latest.isCurrent(token) || requestedProject.current !== id) return;
      setPlanResult(next);
      setResultAt(Date.now());
      window.dispatchEvent(new CustomEvent<PlanLoadedDetail>(planLoadedEvent, { detail: { projectId: id, plan: next.plan } }));
      // A path being typed in the source form is not overwritten by a poll.
      if (!rootEdited.current) setRootInput(next.rootPath);
      setPlanError(null);
    } catch (cause) {
      if (latest.isCurrent(token) && requestedProject.current === id) setPlanError({ projectId: id, message: errorText(cause) });
      throw cause;
    } finally { inFlight.current -= 1; }
  }, [rpc, latest]);

  useEffect(() => {
    if (!projectId) return;
    rootEdited.current = false;
    setSourceError(null);
    loadPlan(projectId).catch(() => undefined);
    // A hidden window does not poll (W-06b); the next visible poll or a focus brings the plan back up to date. The poll

    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible" || inFlight.current > 0) return;
      const slow = window.setTimeout(() => setPollSlow(true), FEEDBACK.slowMs);
      loadPlan(projectId).catch(() => undefined).finally(() => { window.clearTimeout(slow); setPollSlow(false); });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [projectId, loadPlan]);

  const loadSources = useCallback((id: string) => {
    if (!id) return;
    setSourcesState({ loading: true, error: null });
    rpc.call("plan_sources", { projectId: id }).then((answer) => {
      if (requestedProject.current !== id) return;
      setSources({ projectId: id, list: answer.sources, chosen: answer.chosen });
      setSourcesState({ loading: false, error: null });
    }, (cause: unknown) => { if (requestedProject.current === id) setSourcesState({ loading: false, error: errorText(cause) }); });
  }, [rpc]);
  useEffect(() => { setSources(null); loadSources(projectId); }, [projectId, loadSources]);
  /** W-08a: read the plan from another copy; the board is dimmed until the plan of that copy arrives. */
  const pickSource = async (source: PlanSource | null) => {
    if (sourceSwitching) return;
    const id = projectId;
    setSourceSwitching(true);
    try {
      await rpc.call("plan_set_source", { projectId: id, hostId: source?.hostId ?? null, ...(source ? { path: source.path } : {}) });
      await loadPlan(id, true);
      toast.success(source ? tr("Plan from checkout {0}", "План из копии {0}", source.hostName) : tr("Plan from primary checkout", "План из основной копии"));
    } catch (cause) {
      toast.error(tr("Could not switch checkout: {0}", "Не удалось переключить копию: {0}", errorText(cause)), { action: { label: tr("Retry", "Повторить"), onClick: () => void pickSource(source) } });
    } finally {
      setSourceSwitching(false);
      loadSources(id);
    }
  };

  const processMode = planResult?.projectId === projectId && planResult.processes === true;
  const view: ProcessViewId = processMode ? viewChoice : "waves";
  useEffect(() => { setViewChoice("portfolio"); }, [projectId]);

  const [processLatest] = useState(() => ({ portfolio: createLatest(), flow: createLatest(), week: createLatest() }));
  const processInFlight = useRef(0);
  const loadProcess = useCallback(async (target: ProcessDataView, id: string, fresh = false): Promise<void> => {
    const latest = processLatest[target];
    const token = latest.begin();
    processInFlight.current += 1;
    const input = { projectId: id, ...(fresh ? { fresh: true } : {}) };
    try {
      const next = target === "portfolio" ? await rpc.call("process_portfolio", input) : target === "flow" ? await rpc.call("process_flow", input) : await rpc.call("process_week", input);
      if (!latest.isCurrent(token) || requestedProject.current !== id) return;
      setProcessResults((current) => ({ ...current, [target]: { result: next, at: Date.now() } }));
      setProcessErrors((current) => ({ ...current, [target]: undefined }));
    } catch (cause) {
      if (latest.isCurrent(token) && requestedProject.current === id) setProcessErrors((current) => ({ ...current, [target]: { projectId: id, message: errorText(cause) } }));
      throw cause;
    } finally { processInFlight.current -= 1; }
  }, [rpc, processLatest]);

  useEffect(() => {
    if (view === "waves" || !projectId) return;
    loadProcess(view, projectId).catch(() => undefined);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && processInFlight.current === 0) loadProcess(view, projectId).catch(() => undefined);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [view, projectId, loadProcess]);
  const refreshCommand = useCommand(() => Promise.all([loadPlan(projectId, true), view !== "waves" ? loadProcess(view, projectId, true) : null]).then(() => undefined));

  const openFromPortfolio = (row: PortfolioRow) => {
    if (row.projectId === projectId) return;
    if (planResult) setPortfolioOrigin({ projectId, projectName: planResult.projectName });
    setProjectId(row.projectId);
    navigate.toPluginPanel("plan", { subPath: encodeURIComponent(row.projectId), replace: false });
  };
  const backToPortfolio = () => {
    if (!portfolioOrigin) return;
    setProjectId(portfolioOrigin.projectId);
    navigate.toPluginPanel("plan", { subPath: encodeURIComponent(portfolioOrigin.projectId), replace: false });
    setPortfolioOrigin(null);
  };
  const saveRoot = useCommand(async (_signal: AbortSignal, rootPath: string): Promise<void> => {
    setSourceError(null);
    let saved = false;
    try {
      await rpc.call("plan_set_root", { projectId, rootPath });
      saved = true;
      rootEdited.current = false;
      await loadPlan(projectId, true);
    } catch (cause) {
      setSourceError({ message: saved ? tr("Path saved, but the plan could not be read: {0}", "Путь сохранён, но план не прочитан: {0}", errorText(cause)) : tr("Could not save the path: {0}", "Не удалось сохранить путь: {0}", errorText(cause)), retry: () => void saveRoot.start(rootPath) });
    }
  });
  const autoRoot = useCommand(async (): Promise<void> => {
    setSourceError(null);
    let saved = false;
    try {
      await rpc.call("plan_clear_root", { projectId });
      saved = true;
      rootEdited.current = false;
      await loadPlan(projectId, true);
    } catch (cause) {
      setSourceError({ message: saved ? tr("Automatic discovery enabled, but the plan could not be read: {0}", "Поиск источника включён, но план не прочитан: {0}", errorText(cause)) : tr("Could not enable automatic discovery: {0}", "Не удалось включить автоматический поиск: {0}", errorText(cause)), retry: () => void autoRoot.start() });
    }
  });
  const sourceRunning = saveRoot.state.running || autoRoot.state.running;
  const submitRoot = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (!sourceRunning) void saveRoot.start(rootInput);
  };
  const editRoot = (value: string) => { rootEdited.current = true; setRootInput(value); };

  const errorHere = planError?.projectId === projectId ? planError : null;
  // The board shown: the selected project's plan, or the previous project's one (dimmed) while the new one loads.
  const result = planResult && (planResult.projectId === projectId || !errorHere) ? planResult : null;
  const switching = result !== null && result.projectId !== projectId;
  const switchingSeam = useDelayedFlag(switching);
  const staleHere = result !== null && !switching && errorHere ? errorHere : null;
  const retryPlan = () => { setPlanError(null); void refreshCommand.start(); };

  const waveIdsKey = result?.projectId === projectId ? result.plan.waves.map((wave) => wave.id).join("\0") : "";
  useEffect(() => {
    // The session badges stay until the new overview arrives (keyed by project), not blanked on every change of waves.
    if (!projectId || !waveIdsKey) return;
    let current = true;
    let inFlight = false;
    const waveIds = waveIdsKey.split("\0");
    setSessionOverviewError(false);
    const refreshOverview = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const overview = await rpc.call("wave_sessions_overview", { projectId, waveIds });
        if (current) {
          setSessionOverview({ projectId, byWave: Object.fromEntries(overview.waves.map((wave) => [wave.waveId, wave.sessions])) });
          setSessionOverviewError(false);
        }
      } catch {
        if (current) setSessionOverviewError(true);
      } finally { inFlight = false; }
    };
    const onSessionsChanged = (event: Event) => {
      if ((event as CustomEvent<{ projectId: string }>).detail?.projectId === projectId) refreshOverview();
    };
    refreshOverview();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") refreshOverview(); }, 15_000);
    window.addEventListener(sessionsChangedEvent, onSessionsChanged);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.removeEventListener(sessionsChangedEvent, onSessionsChanged);
    };
  }, [rpc, projectId, waveIdsKey]);

  const currentRelease = result?.plan.releases.find((release) => release.status === "в работе") ?? result?.plan.releases[0];
  const attention = result ? attentionWave(result.plan) : undefined;
  const nextAction = attention?.status === "ждёт отсечки"
    ? (attention.demo !== "passed" && Object.values(attention.cutoff).every((value) => value === "passed" || value === "waived")
      ? tr("Run the demo for {0}", "Провести демонстрацию {0}", attention.id.match(/^W-\d+[a-z]*/)?.[0] ?? attention.id) : tr("Close the check for {0}", "Закрыть отсечку {0}", attention.id.match(/^W-\d+[a-z]*/)?.[0] ?? attention.id))
    : attention?.status === "заблокирована" ? tr("Review blockers for {0}", "Разобрать блокировки {0}", attention.id.match(/^W-\d+[a-z]*/)?.[0] ?? attention.id)
    : attention?.status === "требует внимания" ? tr("Continue available work in {0}", "Продолжить доступную работу {0}", attention.id.match(/^W-\d+[a-z]*/)?.[0] ?? attention.id)
    : attention ? tr("Continue {0}", "Продолжить {0}", attention.id.match(/^W-\d+[a-z]*/)?.[0] ?? attention.id) : tr("The plan is waiting for work to begin", "План ожидает начала работы");
  const acceptedAndArchived = (wave: PlanWave) => wave.status === "закрыта" && wave.total > 0 && wave.archived === wave.total;
  const currentWaves = result?.plan.waves.filter((wave) => !acceptedAndArchived(wave)) ?? [];
  const archivedWaves = result?.plan.waves.filter(acceptedAndArchived) ?? [];
  const releaseShare = currentRelease && currentRelease.totalEpics > 0 ? Math.round(currentRelease.doneEpics / currentRelease.totalEpics * 100) : 0;
  const openSource = () => setShowSource(true);
  const processViews: ProcessViewId[] = ["portfolio", "flow", "week", ...(result && result.plan.waves.length > 0 ? ["waves" as const] : [])];

  const processHere = view === "portfolio" && processResults.portfolio?.result.projectId === projectId ? { view, data: processResults.portfolio }
    : view === "flow" && processResults.flow?.result.projectId === projectId ? { view, data: processResults.flow }
    : view === "week" && processResults.week?.result.projectId === projectId ? { view, data: processResults.week }
    : null;
  const processErrorHere = view !== "waves" && processErrors[view]?.projectId === projectId ? processErrors[view] : null;
  const retryProcess = () => {
    if (view === "waves") return;
    setProcessErrors((current) => ({ ...current, [view]: undefined }));
    loadProcess(view, projectId, true).catch(() => undefined);
  };
  const processStale = processHere && processErrorHere ? <span className="inline-flex items-center gap-1.5" data-process-stale="">
    <StaleNote at={processHere.data.at} reason={processErrorHere.message} /><button type="button" className="fb-btn" onClick={retryProcess}>{tr("Retry", "Повторить")}</button></span> : undefined;

  return <div className="pb-page" data-pb="">
    <div className="pb-wrap">
      <header className="pb-head" data-fb-seam-busy={switchingSeam || pollSlow || sourceSwitching || undefined}>
        <h1 className="pb-sr">{tr("Plan", "План")}</h1>
        <div className="pb-head__row">
          <ProjectPicker projects={projects} value={projectId} loading={projectsState.loading} onChange={(id) => {
            setPortfolioOrigin(null);
            setProjectId(id); navigate.toPluginPanel("plan", { subPath: encodeURIComponent(id), replace: true });
          }} />
          {projectId && (sources?.projectId !== projectId || sources.list.length > 1 || sources.chosen) && <SourcePicker
            sources={sources?.projectId === projectId ? sources.list : null} loading={sourcesState.loading} error={sourcesState.error}
            hostId={result?.projectId === projectId ? result.hostId : null} rootPath={result?.projectId === projectId ? result.rootPath : null}
            chosen={sources?.projectId === projectId && sources.chosen} onOpen={() => loadSources(projectId)} onPick={(source) => void pickSource(source)} />}
          <span className="pb-grow" />
          {result && result.projectId === projectId && <PlanAgent projectId={result.projectId} projectName={result.projectName} hostId={result.hostId} rootPath={result.rootPath}
            hostName={(sources?.projectId === projectId ? sources.list.find((item) => item.hostId === result.hostId)?.hostName : undefined) ?? result.hostId} />}
          <span className="pb-vsep" aria-hidden="true" />
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="pb-tgl pb-tgl--icon" aria-label={tr("Show status legend", "Показать легенду статусов")} title={tr("Legend", "Обозначения")}><Icon name="info" /></button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[min(36rem,calc(100vw-2rem))]" mobileTitle={tr("Legend", "Обозначения")}><PlanLegend /></PopoverContent>
          </Popover>
          <button type="button" className="pb-tgl pb-tgl--icon" aria-label={tr("Configure plan source", "Настроить источник плана")} aria-expanded={showSource} aria-controls="plan-source-form"
            title={tr("Plan source", "Источник плана")} onClick={() => setShowSource((open) => !open)}><Icon name="folder-cog" /></button>
          <button type="button" {...busyProps(refreshCommand.state)} onClick={() => void refreshCommand.start()} disabled={!projectId} data-plan-refresh=""
            className="pb-btn" title={tr("Refresh plan from all files, including the archive", "Обновить план: перечитать все файлы, включая архив")}><BusyIcon><Icon name="refresh-cw" size={16} /></BusyIcon><span className="pb-label-md">{tr("Refresh", "Обновить")}</span></button>
        </div>
        {staleHere && <div className="pb-head__note"><span className="inline-flex items-center gap-1.5" data-plan-stale=""><StaleNote at={resultAt} reason={staleHere.message} /><button type="button" className="fb-btn" onClick={() => void refreshCommand.start()}>{tr("Retry", "Повторить")}</button></span></div>}
        <span role="status" className="pb-sr">{switching ? tr("Loading the project plan…", "Загружаю план проекта…") : sourceSwitching ? tr("Loading plan from the selected checkout…", "Загружаю план выбранной копии…") : ""}</span>
      </header>

      <label className="pb-src__language">{tr("Language", "Язык")} <select aria-label={tr("Plan Board language", "Язык доски")} value={language} onChange={(event) => chooseLanguage(event.target.value === "ru" ? "ru" : "en")}><option value="en">English</option><option value="ru">Русский</option></select></label>
      {showSource && <form id="plan-source-form" className="pb-source" style={{ marginTop: 12 }} onSubmit={submitRoot} aria-label={tr("Plan source", "Источник плана")}>
        <div className="pb-formrow">
          <label>{tr("Directory containing plan/ and epics/ on the checkout host", "Каталог с plan/ и epics/ на машине копии")}{result?.projectId === projectId && sources?.list.find((item) => item.hostId === result.hostId) ? ` (${sources.list.find((item) => item.hostId === result.hostId)!.hostName})` : ""}
            <span className="pb-field"><Icon name="folder" />
              <input value={rootInput} readOnly={sourceRunning} placeholder="/path/to/plan" aria-label={tr("Absolute path to the plan", "Абсолютный путь к плану")} onChange={(event) => editRoot(event.target.value)} /></span>
          </label>
          <button type="submit" {...busyProps(saveRoot.state)} className="pb-btn"><span>{tr("Save", "Сохранить")}</span><BusyOverlay /></button>
          <button type="button" {...busyProps(autoRoot.state)} className="pb-btn pb-btn--ghost" title={tr("Find the source automatically: .workbench.local, then the project root", "Найти источник автоматически: .workbench.local, затем корень проекта")}
            onClick={() => { if (!sourceRunning) void autoRoot.start(); }}><BusyIcon><Icon name="wand-sparkles" size={16} /></BusyIcon><span>{tr("Auto", "Авто")}</span></button>
        </div>
        {sourceError && <div style={{ marginTop: 8 }}><InlineError onRetry={sourceError.retry}>{sourceError.message}</InlineError></div>}
      </form>}

      {projectsState.error && <div style={{ marginTop: 12 }}><InlineError onRetry={loadProjects}>{tr("Could not list projects:", "Не удалось загрузить список проектов:")} {projectsState.error}</InlineError></div>}
      {!result && errorHere && <div data-plan-error="" style={{ marginTop: 12 }} className="pb-banner pb-banner--error" role="alert">
        <Icon name="triangle-alert" />
        <span className="pb-banner__text"><b>{tr("Could not read the plan.", "Не удалось прочитать план.")}</b> {errorHere.message}</span>
        <button type="button" className="pb-btn pb-btn--sm" onClick={retryPlan}>{tr("Retry", "Повторить")}</button>
        <button type="button" className="pb-btn pb-btn--sm pb-btn--ghost" onClick={openSource}><Icon name="folder-cog" />{tr("Set plan path", "Настроить путь")}</button>
      </div>}

      {portfolioOrigin && portfolioOrigin.projectId !== projectId && <div className="pb-viewbar">
        <button type="button" className="pb-btn pb-btn--ghost pb-btn--sm" onClick={backToPortfolio} data-portfolio-back=""><Icon name="arrow-left" />{tr("Portfolio ·", "Портфель ·")} {portfolioOrigin.projectName}</button>
      </div>}
      {processMode && processViews.length > 1 && <div className="pb-viewbar" data-plan-views=""><ViewSwitch views={processViews} value={view} onChange={setViewChoice} /></div>}
      {view !== "waves" && (processHere
        ? <div data-fb-dim={switching || undefined} inert={switching} aria-busy={switching || undefined}>
          {processHere.view === "portfolio" && <PortfolioScreen result={processHere.data.result} now={processHere.data.at} onOpen={openFromPortfolio} stale={processStale} />}
          {processHere.view === "flow" && <FlowScreen result={processHere.data.result} source={processHere.data.result} stale={processStale} onOpenThread={(threadId) => navigate.toThread(threadId)} />}
          {processHere.view === "week" && <WeekScreen result={processHere.data.result} stale={processStale} />}
        </div>
        : processErrorHere ? <div data-process-error={view} style={{ marginTop: 12 }} className="pb-banner pb-banner--error" role="alert">
          <Icon name="triangle-alert" />
          <span className="pb-banner__text"><b>{tr("Could not build view “", "Не удалось собрать вид «")}{PROCESS_VIEWS[view].title}».</b> {processErrorHere.message}</span>
          <button type="button" className="pb-btn pb-btn--sm" onClick={retryProcess}>{tr("Retry", "Повторить")}</button>
        </div>
        : <PortfolioSkeleton label={tr("Loading “{0}”…", "Загружаю «{0}»…", PROCESS_VIEWS[view].title)} />)}
      {view === "waves" && result && <div data-plan-board="" data-fb-dim={switching || sourceSwitching || undefined} inert={switching || sourceSwitching} aria-busy={switching || sourceSwitching || undefined}>
        <section className="pb-next" aria-label={tr("Current status", "Текущее состояние")}>
          <div className="pb-next__what">
            <span className="pb-next__label"><Icon name="arrow-right" />{tr("Next", "Дальше")}</span>
            <span className="pb-next__action">{nextAction}</span>
            {attention && <span className="pb-next__wave"><StatusMarkView mark={waveMark(attention)} className="pb-chip" title={tr("Wave status: {0}", "Статус волны: {0}", displayProjectionStatus(attention.status))} />{attention.summary}</span>}
          </div>
          {currentRelease && <div className="pb-release" title={tr("Release {0}: {1}; {2} of {3} epics closed, {4} waves", "Релиз {0}: {1}; закрыто {2} из {3} эпиков, волн {4}", currentRelease.id, displayProjectionStatus(currentRelease.status), currentRelease.doneEpics, currentRelease.totalEpics, currentRelease.waves)}>
            <span className="pb-release__name">{currentRelease.id} · {displayProjectionStatus(currentRelease.status)} {tr("· epics", "· эпики")}</span>
            <span className="pb-release__count"><b>{currentRelease.doneEpics}</b> {tr("of", "из")} {currentRelease.totalEpics} {tr("closed", "закрыто")}</span>
            <span className="pb-progress" role="img" aria-label={tr("{0}% of release epics closed", "Закрыто {0} % эпиков релиза", releaseShare)}><i style={{ width: `${releaseShare}%` }} /></span>
          </div>}
        </section>
        {result.plan.errors.length > 0 && <section role="alert" className="pb-banner pb-banner--warn" style={{ marginBottom: 12 }}>
          <Icon name="file-warning" />
          <span className="pb-banner__text"><b>{tr("Plan read errors:", "Ошибки чтения плана:")} {result.plan.errors.length}</b> {tr("— other files are still shown", "— остальные файлы показаны")}<ul>{result.plan.errors.map((message, index) => <li key={index}>{message}</li>)}</ul></span>
        </section>}
        {sessionOverviewError && <p role="status" className="pb-banner pb-banner--quiet"><Icon name="clock" />{tr("Session states are stale · retrying automatically", "Состояния сессий не обновлены · повторю автоматически")}</p>}
        {result.plan.waves.length === 0 && <div role="status" className="pb-empty" data-plan-empty="">
          <Icon name="layers-3" /><b>{tr("No waves in this plan", "В плане нет волн")}</b><span>{tr("Add files to plan/waves/ and epics/ or choose another plan directory.", "Добавьте файлы в plan/waves/ и epics/ или укажите другой каталог плана.")}</span>
          <button type="button" className="pb-btn" onClick={openSource}><Icon name="folder-cog" />{tr("Plan source", "Источник плана")}</button>
        </div>}
        <ul className="pb-waves" aria-label={tr("Waves", "Волны")}>
          {currentWaves.map((wave) => <WaveCard key={wave.id} wave={wave} current={wave.id === attention?.id} projectId={result.projectId} hostId={result.hostId} rootPath={result.rootPath} sessions={sessionOverview?.projectId === result.projectId ? sessionOverview.byWave[wave.id] ?? [] : []} onCopy={copyId} />)}
        </ul>
        {archivedWaves.length > 0 && <WaveArchive waves={archivedWaves}>
          {archivedWaves.map((wave) => <WaveCard key={wave.id} wave={wave} projectId={result.projectId} hostId={result.hostId} rootPath={result.rootPath} sessions={sessionOverview?.projectId === result.projectId ? sessionOverview.byWave[wave.id] ?? [] : []} onCopy={copyId} />)}
        </WaveArchive>}
      </div>}
      {!result && !errorHere && !projectsState.error && (projectsState.loading || projectId !== "") && <BoardSkeleton />}
      {!result && !projectsState.loading && !projectsState.error && projectId === "" && <div role="status" className="pb-empty" data-plan-empty="">
        <Icon name="folder-x" /><b>{tr("No projects in bb", "В bb нет проектов")}</b><span>{tr("The board reads plan/ and epics/ in a bb project. Add a project to see its waves here.", "План читается из plan/ и epics/ проекта bb. Добавьте проект в bb — его волны появятся здесь.")}</span>
      </div>}
    </div>
  </div>;
}

export default definePluginApp((app) => {
  registerNavPanel(app, { id: "plan", title: tr("Plan", "План"), icon: "plan-board/kanban", path: "plan", component: PlanPage,
    fixedTabs: [{ ...waveSessionTab, component: WaveSessionsTab }, { ...planFileTab, component: PlanFileTab }] });
});
