import { tr } from "../i18n.ts";

// ui/theme.css (--pb-*).
import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { experimental_FileLink as FileLink } from "@get-bb/plugin-sdk/app";
import type { FlowCard, FlowView, NormView, PortfolioRow, PortfolioView, WeekRecurring, WeekView } from "../process-model";
import { ageText, agoText, NORM_WORD, timeText } from "../lib/process-text";
import { Icon } from "./icons";
import { counted, HUMAN_MARK, type StatusMark, waveMark } from "./status";

export type ProcessViewId = "portfolio" | "flow" | "week" | "waves";
export const PROCESS_VIEWS: Record<ProcessViewId, { title: string; icon: string }> = {
  portfolio: { title: tr("Portfolio", "Портфель"), icon: "briefcase" },
  flow: { title: tr("Flow", "Поток"), icon: "columns-3" },
  week: { title: tr("Week", "Неделя"), icon: "calendar-range" },
  waves: { title: tr("Waves", "Волны"), icon: "layers-3" },
};

function Mark({ mark, word, title, className = "pb-stat", children }: { mark: StatusMark; word?: string; title?: string; className?: string; children?: ReactNode }) {
  return <span className={className} data-tone={mark.tone} title={title}><Icon name={mark.icon} />{word ?? mark.word}{children}</span>;
}

export function ViewSwitch({ views, value, onChange }: { views: ProcessViewId[]; value: ProcessViewId; onChange: (view: ProcessViewId) => void }) {
  const refs = useRef(new Map<ProcessViewId, HTMLButtonElement>());
  const move = (event: KeyboardEvent, from: ProcessViewId) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    const edge = event.key === "Home" ? 0 : event.key === "End" ? views.length - 1 : null;
    if (!step && edge === null) return;
    event.preventDefault();
    const next = views[edge ?? (views.indexOf(from) + step + views.length) % views.length];
    onChange(next);
    refs.current.get(next)?.focus();
  };
  return <div className="pb-seg" role="radiogroup" aria-label={tr("View", "Вид")} data-process-views="">
    {views.map((view) => <button key={view} type="button" role="radio" aria-checked={view === value} tabIndex={view === value ? 0 : -1}
      ref={(element) => { if (element) refs.current.set(view, element); else refs.current.delete(view); }}
      className="pb-seg__item" data-view={view} onClick={() => onChange(view)} onKeyDown={(event) => move(event, view)}>
      <Icon name={PROCESS_VIEWS[view].icon} />{PROCESS_VIEWS[view].title}
    </button>)}
  </div>;
}

export function PortfolioSkeleton({ label = tr("Loading portfolio…", "Загружаю портфель…") }: { label?: string }) {
  return <div role="status" aria-label={label} aria-busy="true" data-portfolio-skeleton="" style={{ display: "grid", gap: 20, paddingTop: 14 }}>
    <div style={{ display: "grid", gap: 8 }}><span className="fb-skel" style={{ width: "14%" }} /><span className="fb-skel" style={{ height: 16, width: "40%" }} /><span className="fb-skel" style={{ width: "56%" }} /></div>
    {[3, 2].map((rows, group) => <div key={group} style={{ display: "grid", gap: 10 }}>
      <span className="fb-skel" style={{ height: 14, width: "18%" }} />
      {Array.from({ length: rows }, (_, row) => <div key={row} style={{ display: "grid", gridTemplateColumns: "minmax(6rem, 10rem) 1fr 5rem", gap: 12, padding: "4px 8px" }}>
        <span className="fb-skel" /><span className="fb-skel" style={{ width: `${70 - row * 12}%` }} /><span className="fb-skel" />
      </div>)}
    </div>)}
  </div>;
}

const BLOCKED: StatusMark = { word: tr("blocked", "заблокировано"), icon: "circle-slash", tone: "blocked" };
const shortWave = (id: string) => id.match(/^W-\d+[a-z]*/)?.[0] ?? id;

function RowState({ row, directionTitle }: { row: PortfolioRow; directionTitle: string | null }) {
  if (row.wave) {
    const mark = waveMark(row.wave);
    const share = row.wave.total ? Math.round(row.wave.done / row.wave.total * 100) : 0;
    return <span className="pb-pr__wave">
      <Mark mark={mark} className="pb-chip" title={tr("Wave status: {0}", "Статус волны: {0}", row.wave.status)} />
      <span className="pb-pr__wid">{shortWave(row.wave.id)}</span>
      <span className="pb-pr__summary" title={row.wave.summary}>{row.wave.summary}</span>
      <span className="pb-pr__prog" title={tr("{0} of {1} wave epics closed", "Закрыто {0} из {1} эпиков волны", row.wave.done, row.wave.total)}><b>{row.wave.done}</b> {tr("of", "из")} {row.wave.total}</span>
      <span className="pb-progress pb-pr__bar" role="img" aria-label={tr("{0}% of wave epics closed", "Закрыто {0} % эпиков волны", share)}><i style={{ width: `${share}%` }} /></span>
    </span>;
  }
  if (row.state === "process") return <span className="pb-pr__wave">
    <span className="pb-chip" data-tone="idle"><Icon name="workflow" />{tr("Process board", "Режим процессов")}</span>
    {row.flow && <span className="pb-pr__summary">{tr("open", "открыто")} {row.flow.open} {tr("· needs owner decision", "· ждёт решения владельца")} {row.flow.waitingOwner}{row.flow.breached ? tr(" · {0} breached", " · норматив нарушен {0}", row.flow.breached) : ""}</span>}
  </span>;
  if (row.state === "error") return <span className="pb-pr__wave">
    <Mark mark={{ word: tr("could not read the plan", "план не прочитан"), icon: "triangle-alert", tone: "blocked" }} />
    <span className="pb-pr__summary" title={row.reason ?? ""}>{row.reason}</span>
  </span>;
  if (row.state === "plan") return <span className="pb-pr__wave"><Mark mark={{ word: tr("all waves closed", "все волны закрыты"), icon: "circle-check", tone: "done" }} /></span>;
  return <span className="pb-pr__wave"><span className="pb-pr__summary">{directionTitle ?? tr("Unassigned", "Без направления")}</span></span>;
}

function RowSignals({ row }: { row: PortfolioRow }) {
  const orders = row.orders;
  return <span className="pb-pr__signals">
    {row.blocked > 0 && <Mark mark={BLOCKED} title={tr("Blocked epics in open waves", "Заблокированных эпиков в открытых волнах")}><b>&nbsp;{row.blocked}</b></Mark>}
    {row.humanBlocked > 0 && <Mark mark={HUMAN_MARK} word={tr("need a human decision", "ждут человека")} title={tr("Epics waiting for a person (needs-human)", "Эпиков, ждущих человека (needs-human)")}><b>&nbsp;{row.humanBlocked}</b></Mark>}
    {row.lateDays > 0 && <span className="pb-chip" data-tone="blocked" title={tr("Open wave past its due date", "Незакрытая волна после срока")}><Icon name="triangle-alert" />{tr("late by", "опаздывает на")} {row.lateDays} {tr("days", "дн.")}</span>}
    {row.planErrors > 0 && <Mark mark={{ word: tr("plan errors", "ошибок плана"), icon: "file-warning", tone: "warn" }}><b>&nbsp;{row.planErrors}</b></Mark>}
    {orders.open > 0 && <Mark mark={{ word: tr("requests", "поручений"), icon: orders.waitingOwner ? "hand" : "list-todo", tone: orders.breached ? "blocked" : orders.waitingOwner ? "waiting" : "idle" }}
      title={orders.items.map((item) => `${item.title} · ${item.status}${item.norm && item.norm.state !== "ok" ? ` · ${item.norm.label}` : ""}`).join("\n")}>
      <b>&nbsp;{orders.open}</b>{orders.waitingOwner > 0 && <>{tr(", need a decision\u00a0", ", ждут решения\u00a0")}<b>{orders.waitingOwner}</b></>}{orders.breached > 0 && <>{tr(", breached\u00a0", ", норматив нарушен\u00a0")}<b>{orders.breached}</b></>}
    </Mark>}
  </span>;
}

function RowView({ row, zone, now, directionTitle, onOpen }: { row: PortfolioRow; zone: string; now: number; directionTitle: string | null; onOpen: (row: PortfolioRow) => void }) {
  const activity = row.lastActivity;
  return <li className="pb-pr" data-state={row.state} data-project={row.projectId}>
    <button type="button" className="pb-pr__open" data-portfolio-row="" onClick={() => onOpen(row)}
      aria-label={tr("{0}: open the project plan", "{0}: открыть план проекта", row.name)} title={tr("Open the plan for {0}", "Открыть план проекта {0}", row.name)}>
      <span className="pb-pr__name">{row.name}</span>
    </button>
    <RowState row={row} directionTitle={directionTitle} />
    <RowSignals row={row} />
    <span className="pb-pr__act" title={activity ? tr("Last thread activity: {0} · {1}", "Последняя активность тредов: {0} · {1}", timeText(activity.at, zone), activity.title) : tr("This project has no threads", "У проекта нет тредов")}>
      <Icon name="clock" />{activity ? agoText(activity.at, now) : tr("no threads", "тредов нет")}
    </span>
  </li>;
}

export function PortfolioScreen({ result, now, stale, onOpen }: {
  result: { projectName: string; portfolio: PortfolioView };
  now: number;
  stale?: ReactNode;
  onOpen: (row: PortfolioRow) => void;
}) {
  const { portfolio } = result;
  const totals = portfolio.totals;
  const directions = new Map(portfolio.groups.map((group) => [group.id, group.title]));
  const listRef = useRef<HTMLDivElement>(null);
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-portfolio-row]") ?? []);
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
    rows[next]?.focus();
  };
  const empty = portfolio.groups.length === 0 && portfolio.uncontrolled.length === 0;
  return <div data-portfolio="">
    <section className="pb-next" aria-label={tr("Portfolio overview", "Портфель: сводка")}>
      <div className="pb-next__what">
        <span className="pb-next__label"><Icon name="briefcase" />{tr("Portfolio ·", "Портфель ·")} {result.projectName}</span>
        <span className="pb-next__action">{totals.controlled} {tr("tracked ·", "под контролем ·")} {totals.uncontrolled} {tr("untracked", "не под контролем")}</span>
        <span className="pb-next__wave">
          {totals.blocked > 0 && <Mark mark={BLOCKED} word={tr("blocked epics", "заблокировано эпиков")}><b>&nbsp;{totals.blocked}</b></Mark>}
          {totals.humanBlocked > 0 && <Mark mark={HUMAN_MARK} word={tr("need a human decision", "ждут человека")}><b>&nbsp;{totals.humanBlocked}</b></Mark>}
          {totals.late > 0 && <span className="pb-chip" data-tone="blocked"><Icon name="triangle-alert" />{tr("late:", "опаздывают:")} {counted(totals.late, [tr("project", "проект"), tr("projects", "проекта"), tr("projects", "проектов")])}</span>}
          <Mark mark={{ word: tr("requests", "поручений"), icon: "list-todo", tone: totals.ordersBreached ? "blocked" : totals.ordersWaiting ? "waiting" : "idle" }}>
            <b>&nbsp;{totals.openOrders}</b>{totals.ordersWaiting > 0 && <>{tr(", need a decision\u00a0", ", ждут решения\u00a0")}<b>{totals.ordersWaiting}</b></>}{totals.ordersBreached > 0 && <>{tr(", breached\u00a0", ", норматив нарушен\u00a0")}<b>{totals.ordersBreached}</b></>}
          </Mark>
        </span>
      </div>
      <div className="pb-release">
        <span className="pb-release__name">{tr("bb projects", "проектов bb")}</span>
        <span className="pb-release__count"><b>{totals.projects}</b></span>
        <span className="pb-meta" title={tr("Collected {0} ({1})", "Собрано {0} ({1})", timeText(portfolio.generatedAt, portfolio.timezone), portfolio.timezone)}>{tr("on", "на")} {timeText(portfolio.generatedAt, portfolio.timezone).slice(-5)}</span>
      </div>
    </section>
    {stale && <div className="pb-pf__note">{stale}</div>}
    {portfolio.errors.length > 0 && <section role="alert" className="pb-banner pb-banner--warn" style={{ marginBottom: 12 }} data-portfolio-errors="">
      <Icon name="file-warning" />
      <span className="pb-banner__text"><b>{tr("Process format errors:", "Ошибки формата процессов:")} {portfolio.errors.length}</b> {tr("– other items are shown", "– остальное посчитано")}<ul>{portfolio.errors.map((message, index) => <li key={index}>{message}</li>)}</ul></span>
    </section>}
    {(portfolio.unknownProjects.length > 0 || portfolio.orphanOrders.length > 0) && <p className="pb-banner pb-banner--quiet" role="status">
      <Icon name="info" />
      {portfolio.unknownProjects.length > 0 && <span>{tr("Not in bb:", "Нет в bb:")} {portfolio.unknownProjects.map((item) => `${item.id} (${directions.get(item.direction) ?? item.direction})`).join(", ")}.&nbsp;</span>}
      {portfolio.orphanOrders.length > 0 && <span>{tr("Requests without a bb project:", "Поручения без проекта bb:")} {portfolio.orphanOrders.map((item) => item.title).join("; ")}.</span>}
    </p>}
    {empty ? <div role="status" className="pb-empty" data-portfolio-empty="">
      <Icon name="briefcase" /><b>{tr("No projects in the portfolio", "В портфеле нет проектов")}</b><span>{tr("The portfolio uses bb projects and directions in processes.yaml. Add projects in bb or to directions.", "Портфель строится по проектам bb и направлениям processes.yaml. Добавьте проекты в bb или в directions.")}</span>
    </div> : <div className="pb-pf" ref={listRef} onKeyDown={moveFocus}>
      {portfolio.groups.map((group) => <section key={group.id ?? "_none"} className="pb-pf__group" aria-labelledby={`pb-pf-${group.id ?? "none"}`} data-direction={group.id ?? ""}>
        <div className="pb-pf__head">
          <h2 className="pb-pf__title" id={`pb-pf-${group.id ?? "none"}`}>{group.title}<span className="pb-count">{group.rows.length}</span></h2>
          {group.goal && <p className="pb-pf__goal">{group.goal}</p>}
        </div>
        <ul className="pb-pf__rows">{group.rows.map((row) => <RowView key={row.projectId} row={row} zone={portfolio.timezone} now={now} directionTitle={directions.get(row.direction) ?? null} onOpen={onOpen} />)}</ul>
      </section>)}
      {portfolio.uncontrolled.length > 0 && <section className="pb-pf__group" data-off="" aria-labelledby="pb-pf-off" data-portfolio-off="">
        <div className="pb-pf__head">
          <h2 className="pb-pf__title" id="pb-pf-off"><Icon name="unplug" />{tr("Untracked", "Не под контролем")}<span className="pb-count">{portfolio.uncontrolled.length}</span></h2>
          <p className="pb-pf__goal">{tr("No plan in this repository. Connect a plan to start tracking it.", "Нет плана в репозитории. Подключите план, чтобы отслеживать проект.")}</p>
        </div>
        <ul className="pb-pf__rows">{portfolio.uncontrolled.map((row) => <RowView key={row.projectId} row={row} zone={portfolio.timezone} now={now} directionTitle={directions.get(row.direction) ?? null} onOpen={onOpen} />)}</ul>
      </section>}
    </div>}
  </div>;
}

function FormatErrors({ errors }: { errors: string[] }) {
  if (!errors.length) return null;
  return <section role="alert" className="pb-banner pb-banner--warn" style={{ marginBottom: 12 }} data-process-errors="">
    <Icon name="file-warning" />
    <span className="pb-banner__text"><b>{tr("Process format errors:", "Ошибки формата процессов:")} {errors.length}</b> {tr("– other items are shown", "– остальное посчитано")}<ul>{errors.map((message, index) => <li key={index}>{message}</li>)}</ul></span>
  </section>;
}

const NORM_MARK: Record<NormView["state"], { icon: string; tone: StatusMark["tone"] }> = {
  breached: { icon: "triangle-alert", tone: "blocked" },
  soon: { icon: "hourglass", tone: "warn" },
  ok: { icon: "circle", tone: "idle" },
};
type SourceRef = { hostId: string; rootPath: string };
const hostPath = (source: SourceRef, relative: string) => `${source.rootPath.replace(/\/+$/, "")}/${relative}`;

function CardView({ card, zone, source, onOpenThread }: { card: FlowCard; zone: string; source: SourceRef; onOpenThread: (threadId: string) => void }) {
  const norm = card.norm;
  const mark = norm ? NORM_MARK[norm.state] : null;
  return <li className="pb-card" data-norm={norm?.state ?? "none"} data-missing={card.missing || undefined} data-card={card.key}>
    <span className="pb-card__proc">{card.processTitle}</span>
    {card.path
      ? <FileLink target={{ kind: "host", hostId: source.hostId, path: hostPath(source, card.path) }} className="pb-card__title" title={`${card.title} · ${card.path}`}>{card.title}</FileLink>
      : <span className="pb-card__title">{card.title}</span>}
    <span className="pb-card__meta">
      {card.ageHours !== null && <span title={card.createdAt ? tr("Created {0}", "Создано {0}", timeText(card.createdAt, zone)) : undefined}>{tr("age", "возраст")} {ageText(card.ageHours)}</span>}
      {card.column !== "closed" && card.statusHours !== null && card.statusHours !== card.ageHours && <span>{tr("in status", "в статусе")} {ageText(card.statusHours)}</span>}
      {card.due && <span>{tr("due", "срок")} {timeText(card.due, zone)}</span>}
      {card.closedAt && <span>{tr("closed", "закрыто")} {timeText(card.closedAt, zone)}</span>}
    </span>
    {norm && mark && <span className="pb-stat" data-tone={mark.tone} title={tr("Rule “{0}”: due {1}", "Норматив «{0}»: срок {1}", norm.label, timeText(norm.deadline, zone))}>
      <Icon name={mark.icon} />{norm.state === "ok" ? NORM_WORD.ok : norm.state === "soon" ? tr("{0}: due {1}", "{0}: до {1}", NORM_WORD.soon, timeText(norm.deadline, zone)) : `${NORM_WORD.breached}: ${norm.label}`}
    </span>}
    {(card.links.thread || card.links.file) && <span className="pb-card__acts">
      {card.links.thread && <button type="button" className="pb-btn pb-btn--ghost pb-btn--sm" onClick={() => onOpenThread(card.links.thread!)} aria-label={tr("Open thread “{0}”", "Открыть тред «{0}»", card.title)}><Icon name="message-square" />{tr("Thread", "Тред")}</button>}
      {card.links.file && <FileLink target={{ kind: "host", hostId: source.hostId, path: hostPath(source, card.links.file) }} className="pb-btn pb-btn--ghost pb-btn--sm" title={card.links.file}><Icon name="file" />{tr("File", "Файл")}</FileLink>}
    </span>}
  </li>;
}

export function FlowScreen({ result, source, stale, onOpenThread }: {
  result: { projectName: string; flow: FlowView };
  source: SourceRef;
  stale?: ReactNode;
  onOpenThread: (threadId: string) => void;
}) {
  const { flow } = result;
  const [waitingOnly, setWaitingOnly] = useState(false);
  const columns = waitingOnly ? flow.columns.filter((column) => column.id === "waiting_owner") : flow.columns;
  const cards = waitingOnly ? flow.cards.filter((card) => card.column === "waiting_owner") : flow.cards;
  const lanes = flow.lanes.map((lane) => ({ ...lane, cards: cards.filter((card) => card.direction === lane.id) })).filter((lane) => lane.cards.length > 0);
  const t = flow.totals;
  const open = flow.processes.filter((process) => process.open > 0);
  return <div data-flow="">
    <section className="pb-next" aria-label={tr("Flow overview", "Поток: сводка")}>
      <div className="pb-next__what">
        <span className="pb-next__label"><Icon name="columns-3" />{tr("Flow ·", "Поток ·")} {result.projectName}</span>
        <span className="pb-next__action">{t.open} {tr("open ·", "открыто ·")} {t.waitingOwner} {tr("needs owner decision", "ждёт решения владельца")}</span>
        <span className="pb-next__wave">
          {t.breached > 0 && <Mark mark={{ word: tr("breached", "норматив нарушен"), icon: "triangle-alert", tone: "blocked" }}><b>&nbsp;{t.breached}</b></Mark>}
          {t.soon > 0 && <Mark mark={{ word: tr("due soon", "скоро"), icon: "hourglass", tone: "warn" }}><b>&nbsp;{t.soon}</b></Mark>}
          {open.map((process) => <span key={process.id} className="pb-stat pb-stat--quiet">{process.title}<b>&nbsp;{process.open}</b></span>)}
          <span className="pb-stat pb-stat--quiet">{tr("closed in the last 7 days", "закрыто за 7 дней")}<b>&nbsp;{t.closed}</b></span>
        </span>
      </div>
      <button type="button" className="pb-tgl" aria-pressed={waitingOnly} onClick={() => setWaitingOnly(!waitingOnly)} data-flow-waiting=""
        title={tr("Show only items that need an owner decision", "Показать только то, что ждёт решения владельца")}><Icon name="hand" />{tr("Needs owner decision", "Ждёт решения владельца")}<span className="pb-count">{t.waitingOwner}</span></button>
    </section>
    {stale && <div className="pb-pf__note">{stale}</div>}
    <FormatErrors errors={flow.errors} />
    {lanes.length === 0 ? <div role="status" className="pb-empty" data-flow-empty="">
      <Icon name={waitingOnly ? "hand" : "columns-3"} />
      <b>{waitingOnly ? tr("No owner decisions are needed", "Нет задач, ожидающих решения владельца") : tr("No items in the flow", "В потоке пусто")}</b>
      <span>{waitingOnly ? tr("No owner decisions are needed right now.", "Решений владельца сейчас не требуется.") : tr("No open items or items closed in the last 7 days. They appear here when the process records them.", "Открытых элементов и закрытых за 7 дней нет: заметки, звонки, задачи и поручения появятся здесь, когда они появятся в журнале процессов.")}</span>
    </div> : <div className="pb-flow" style={{ "--pb-flow-cols": columns.length } as CSSProperties}>
      <div className="pb-flow__cols" aria-hidden="true">{columns.map((column) => <span key={column.id} className="pb-flow__col">{column.title}<span className="pb-count">{cards.filter((card) => card.column === column.id).length}</span></span>)}</div>
      {lanes.map((lane) => <section key={lane.id ?? "_none"} className="pb-flow__lane" aria-labelledby={`pb-fl-${lane.id ?? "none"}`} data-lane={lane.id ?? ""}>
        <div className="pb-pf__head"><h2 className="pb-pf__title" id={`pb-fl-${lane.id ?? "none"}`}>{lane.title}<span className="pb-count">{lane.cards.length}</span></h2></div>
        <div className="pb-flow__grid">{columns.map((column) => {
          const own = lane.cards.filter((card) => card.column === column.id);
          return <div key={column.id} className="pb-flow__cell" data-column={column.id} data-empty={own.length ? undefined : ""} role="group" aria-label={`${lane.title}: ${column.title}`}>
            <span className="pb-flow__label">{column.title}<span className="pb-count">{own.length}</span></span>
            {own.length > 0 && <ul className="pb-flow__cards">{own.map((card) => <CardView key={card.key} card={card} zone={flow.timezone} source={source} onOpenThread={onOpenThread} />)}</ul>}
          </div>;
        })}</div>
      </section>)}
    </div>}
  </div>;
}

const RECURRING_MARK: Record<WeekRecurring["state"], StatusMark> = {
  done: { word: tr("completed on time", "сделано в срок"), icon: "circle-check", tone: "done" },
  late: { word: tr("completed late", "сделано после срока"), icon: "circle-alert", tone: "warn" },
  open: { word: tr("in progress, due later", "в работе, срок впереди"), icon: "circle-dot", tone: "active" },
  missing: { word: tr("no entry, due later", "записи нет, срок впереди"), icon: "circle-dashed", tone: "idle" },
  overdue: { word: tr("not completed by the deadline", "не сделано к сроку"), icon: "triangle-alert", tone: "blocked" },
};

export function WeekScreen({ result, stale }: { result: { projectName: string; week: WeekView }; stale?: ReactNode }) {
  const { week } = result;
  const zone = week.timezone;
  const openViolations = week.violations.filter((item) => !item.resolved).length;
  const block = (id: string, title: string, children: ReactNode, empty: string | null = null) => <section className="pb-wk__block" aria-labelledby={`pb-wk-${id}`} data-week-block={id}>
    <div className="pb-pf__head"><h2 className="pb-pf__title" id={`pb-wk-${id}`}>{title}</h2></div>
    {empty ? <p className="pb-banner pb-banner--quiet"><Icon name="circle-check" />{empty}</p> : children}
  </section>;
  const counts = (items: { id: string | null; title: string; count: number }[]) => <ul className="pb-wk__list">
    {items.map((item) => <li key={item.id ?? "_none"} className="pb-wk__row" data-zero={item.count ? undefined : ""}><span className="pb-wk__grow">{item.title}</span><b className="pb-num">{item.count}</b></li>)}
  </ul>;
  return <div data-week="">
    <section className="pb-next" aria-label={tr("Week overview", "Неделя: сводка")}>
      <div className="pb-next__what">
        <span className="pb-next__label"><Icon name="calendar-range" />{tr("Week ·", "Неделя ·")} {result.projectName}</span>
        <span className="pb-next__action">{tr("closed", "закрыто")} {week.closed.total} {tr("· breaches", "· нарушений")} {week.violations.length}</span>
        <span className="pb-next__wave"><span>{timeText(week.from, zone)} – {timeText(week.to, zone)} · {week.period}</span>
          {openViolations > 0 && <Mark mark={{ word: tr("unresolved", "не снято"), icon: "triangle-alert", tone: "blocked" }}><b>&nbsp;{openViolations}</b></Mark>}</span>
      </div>
    </section>
    {stale && <div className="pb-pf__note">{stale}</div>}
    <FormatErrors errors={week.errors} />
    <div className="pb-wk">
      {block("closed", tr("Closed in the last 7 days", "Закрыто за 7 дней"), <div className="pb-wk__split">
        <div><span className="pb-wk__sub">{tr("By process", "По процессам")}</span>{counts(week.closed.byProcess)}</div>
        <div><span className="pb-wk__sub">{tr("By direction", "По направлениям")}</span>{counts(week.closed.byDirection)}</div>
      </div>)}
      {block("recurring", tr("Recurring commitments", "Регулярные обязательства"), <ul className="pb-wk__list">
        {week.recurring.map((item) => <li key={`${item.processId}/${item.period}`} className="pb-wk__row">
          <span className="pb-wk__grow">{item.processTitle} <span className="pb-wk__sub">{item.period}</span></span>
          <Mark mark={RECURRING_MARK[item.state]} className="pb-chip" />
          <span className="pb-wk__sub">{tr("due", "срок")} {timeText(item.due, zone)}{item.doneAt ? tr(" · completed {0}", " · сделано {0}", timeText(item.doneAt, zone)) : ""}</span>
        </li>)}
      </ul>, week.recurring.length ? null : tr("No recurring commitments in processes.yaml.", "Регулярных обязательств в processes.yaml нет."))}
      {block("violations", tr("Rule breaches", "Нарушения нормативов"), <ul className="pb-wk__list">
        {week.violations.map((item, index) => <li key={`${item.processId}/${item.itemId}/${item.label}/${index}`} className="pb-wk__row">
          <Mark mark={item.resolved ? { word: tr("resolved", "снято"), icon: "circle-minus", tone: "idle" } : { word: tr("breached", "нарушено"), icon: "triangle-alert", tone: "blocked" }} />
          <span className="pb-wk__grow"><b>{item.title}</b> <span className="pb-wk__sub">{item.processTitle} · {item.label}</span></span>
          <span className="pb-wk__sub">{timeText(item.at, zone)}</span>
        </li>)}
      </ul>, week.violations.length ? null : tr("No rules were breached this week.", "За неделю нормативы не нарушались."))}
      {block("goals", tr("Directions and goals", "Направления и цели"), <ul className="pb-wk__list">
        {week.directions.filter((item) => item.goal || item.closed || item.open).map((item) => <li key={item.id ?? "_none"} className="pb-wk__row pb-wk__row--goal">
          <span className="pb-wk__grow"><b>{item.title}</b>{item.goal && <span className="pb-wk__sub"> · {item.goal}</span>}</span>
          <span className="pb-wk__sub">{tr("closed", "закрыто")} <b>{item.closed}</b> {tr("· open", "· открыто")} <b>{item.open}</b></span>
          {item.items.length > 0 && <ul className="pb-wk__done">{item.items.map((done) => <li key={`${done.processId}/${done.id}`}>{done.title}</li>)}</ul>}
        </li>)}
      </ul>)}
    </div>
  </div>;
}
