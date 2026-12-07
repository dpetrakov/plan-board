import { tr, displayProjectionStatus, locale, language } from "../i18n.ts";

import type { FlowView, NormState, PortfolioRow, PortfolioView, WeekView } from "../process-model";

export const NORM_WORD: Record<NormState, string> = { ok: tr("on track", "в норме"), soon: tr("due soon", "скоро"), breached: tr("breached", "нарушен") };
const number = new Intl.NumberFormat(locale);

export function ageText(hours: number | null): string {
  if (hours === null) return "";
  if (hours < 1) return tr("less than an hour", "меньше часа");
  if (hours < 48) return tr("{0} h", "{0} ч", number.format(Math.floor(hours)));
  return tr("{0} days", "{0} дн.", number.format(Math.floor(hours / 24)));
}
const formats = new Map<string, Intl.DateTimeFormat>();

export function timeText(iso: string | null, zone: string): string {
  if (!iso) return "";
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { timeZone: zone, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    formats.set(zone, format);
  }
  return format.format(new Date(iso)).replace(",", "");
}
const relative = new Intl.RelativeTimeFormat(language, { numeric: "auto" });

export function agoText(iso: string | null, now: number): string {
  if (!iso) return "";
  const minutes = Math.round((Date.parse(iso) - now) / 60_000);
  if (minutes > -60) return relative.format(Math.min(0, minutes), "minute");
  const hours = Math.round(minutes / 60);
  if (hours > -24) return relative.format(hours, "hour");
  return relative.format(Math.round(hours / 24), "day");
}

function rowText(row: PortfolioRow, zone: string): string {
  const facts: string[] = [];
  if (row.state === "process" && row.flow) facts.push(tr("process board: {0} open, {1} need an owner decision, {2} breached", "режим процессов: открыто {0}, ждёт решения владельца {1}, нарушено {2}", row.flow.open, row.flow.waitingOwner, row.flow.breached));
  if (row.wave) facts.push(`${row.wave.id} ${displayProjectionStatus(row.wave.status)} ${row.wave.done}/${row.wave.total}`);
  else if (row.state === "plan") facts.push(tr("all waves closed", "все волны закрыты"));
  if (row.state === "error") facts.push(tr("could not read plan: {0}", "план не прочитан: {0}", row.reason ?? ""));
  if (row.blocked) facts.push(tr("{0} blocked epics", "заблокировано эпиков {0}", row.blocked));
  if (row.humanBlocked) facts.push(tr("{0} need a human decision", "ждут человека {0}", row.humanBlocked));
  if (row.lateDays) facts.push(tr("{0} days late", "опаздывает на {0} дн.", row.lateDays));
  if (row.planErrors) facts.push(tr("{0} plan errors", "ошибок плана {0}", row.planErrors));
  if (row.orders.open) facts.push(tr("{0} requests{1}{2}", "поручений {0}{1}{2}", row.orders.open, row.orders.waitingOwner ? tr(", {0} need a decision", ", ждут решения {0}", row.orders.waitingOwner) : "", row.orders.breached ? tr(", {0} breached", ", норматив нарушен {0}", row.orders.breached) : ""));
  facts.push(row.lastActivity ? tr("activity {0}", "активность {0}", timeText(row.lastActivity.at, zone)) : tr("no threads", "тредов нет"));
  return `  ${row.name} (${row.projectId})  ${facts.join(" · ")}`;
}

export function portfolioText(projectName: string, view: PortfolioView): string {
  const t = view.totals;
  const lines = [
    tr("Portfolio {0}: {1} projects, {2} tracked, {3} untracked; {4} blocked epics, {5} waiting for a person, {6} late; {7} requests, {8} need a decision, {9} breached", "Портфель {0}: проектов {1}, под контролем {2}, не под контролем {3}; заблокировано эпиков {4}, ждут человека {5}, опаздывают {6}; поручений {7}, ждут решения {8}, норматив нарушен {9}", projectName, t.projects, t.controlled, t.uncontrolled, t.blocked, t.humanBlocked, t.late, t.openOrders, t.ordersWaiting, t.ordersBreached),
  ];
  for (const group of view.groups) {
    lines.push(group.goal ? `${group.title} · ${group.goal}` : group.title);
    for (const row of group.rows) lines.push(rowText(row, view.timezone));
  }
  if (view.uncontrolled.length) {
    lines.push(tr("Untracked (no plan)", "Не под контролем (нет плана)"));
    const directions = new Map(view.groups.map((group) => [group.id, group.title]));
    for (const row of view.uncontrolled) lines.push(`  ${row.name} (${row.projectId})  ${row.direction ? `${directions.get(row.direction) ?? row.direction} · ` : ""}${row.lastActivity ? tr("activity {0}", "активность {0}", timeText(row.lastActivity.at, view.timezone)) : tr("no threads", "тредов нет")}`);
  }
  if (view.unknownProjects.length) lines.push(tr("Not in bb: {0}", "Нет в bb: {0}", view.unknownProjects.map((item) => `${item.id} (${item.direction})`).join(", ")));
  if (view.orphanOrders.length) lines.push(tr("Requests without a bb project: {0}", "Поручения без проекта bb: {0}", view.orphanOrders.map((item) => `${item.id} (${item.project || tr("no project", "без project")})`).join(", ")));
  if (view.errors.length) lines.push(tr("Errors: {0}", "Ошибки: {0}", view.errors.join("; ")));
  return lines.join("\n");
}

export function flowText(projectName: string, view: FlowView): string {
  const t = view.totals;
  const lines = [tr("Flow {0}: {1} open, {2} need an owner decision, {3} breached, {4} due soon; {5} closed in 7 days", "Поток {0}: открыто {1}, ждёт решения владельца {2}, норматив нарушен {3}, скоро {4}; закрыто за 7 дней {5}", projectName, t.open, t.waitingOwner, t.breached, t.soon, t.closed)];
  const lane = new Map(view.lanes.map((item) => [item.id, item.title]));
  for (const column of view.columns) {
    const cards = view.cards.filter((card) => card.column === column.id);
    if (!cards.length) continue;
    lines.push(`${column.title} (${cards.length})`);
    for (const card of cards) {
      const facts = [card.processTitle, lane.get(card.direction) ?? tr("Unassigned", "Без направления")];
      if (card.ageHours !== null) facts.push(tr("age {0}", "возраст {0}", ageText(card.ageHours)));
      if (card.due) facts.push(tr("due {0}", "срок {0}", timeText(card.due, view.timezone)));
      if (card.norm) facts.push(card.norm.state === "soon" ? tr("{0}, due {1}: {2}", "{0}, до {1}: {2}", NORM_WORD.soon, timeText(card.norm.deadline, view.timezone), card.norm.label) : `${NORM_WORD[card.norm.state]}: ${card.norm.label}${card.norm.state === "ok" ? "" : ` (${timeText(card.norm.deadline, view.timezone)})`}`);
      lines.push(`  ${card.norm?.state === "breached" ? "! " : ""}${card.title} [${card.id}]  ${facts.join(" · ")}`);
    }
  }
  if (!view.cards.length) lines.push(tr("No items", "Элементов нет"));
  if (view.errors.length) lines.push(tr("Errors: {0}", "Ошибки: {0}", view.errors.join("; ")));
  return lines.join("\n");
}

const RECURRING_WORD: Record<WeekView["recurring"][number]["state"], string> = {
  done: tr("completed on time", "сделано в срок"), late: tr("completed late", "сделано после срока"), open: tr("in progress, due later", "в работе, срок впереди"), missing: tr("no entry, due later", "записи нет, срок впереди"), overdue: tr("not completed by the deadline", "не сделано к сроку"),
};
export function weekText(projectName: string, view: WeekView): string {
  const lines = [tr("Week {0}: {1} – {2} ({3}); {4} closed, {5} breaches", "Неделя {0}: {1} – {2} ({3}); закрыто {4}, нарушений нормативов {5}", projectName, timeText(view.from, view.timezone), timeText(view.to, view.timezone), view.period, view.closed.total, view.violations.length)];
  const closed = view.closed.byProcess.filter((item) => item.count).map((item) => `${item.title} ${item.count}`);
  if (closed.length) lines.push(tr("Closed by process: {0}", "Закрыто по процессам: {0}", closed.join(", ")));
  for (const direction of view.directions) {
    if (!direction.closed && !direction.open && !direction.goal) continue;
    lines.push(tr("{0}{1}: {2} closed, {3} open{4}", "{0}{1}: закрыто {2}, открыто {3}{4}", direction.title, direction.goal ? tr(" · goal: {0}", " · цель: {0}", direction.goal) : "", direction.closed, direction.open, direction.items.length ? ` (${direction.items.slice(0, 5).map((item) => item.title).join("; ")})` : ""));
  }
  for (const item of view.recurring) lines.push(tr("{0} {1}: {2} (due {3})", "{0} {1}: {2} (срок {3})", item.processTitle, item.period, RECURRING_WORD[item.state], timeText(item.due, view.timezone)));
  for (const item of view.violations) lines.push(`${item.resolved ? tr("resolved", "снято") : tr("breached", "нарушено")}: ${item.processTitle} · ${item.title} · ${item.label} (${timeText(item.at, view.timezone)})`);
  if (view.errors.length) lines.push(tr("Errors: {0}", "Ошибки: {0}", view.errors.join("; ")));
  return lines.join("\n");
}
