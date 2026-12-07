import assert from "node:assert/strict";
import test from "node:test";
import { buildPlan } from "../model.ts";
import {
  attentionWave, buildProcessBoard, flowView, isoWeek, isProcessBoardFile, itemNorm, missingPeriods, parseProcessConfig, parseTime,
  periodAt, periodTime, portfolioView, shiftPeriod, validPeriod, weekView, zonedTime,
} from "../process-model.ts";

const CONFIG = `kind: process-board
version: 1
timezone: Europe/Moscow
directions:
  - id: northwind
    title: Northwind
    goal: MVP с полным циклом
    projects: [proj_bind, proj_fleet]
  - id: contoso
    title: CONTOSO
    projects: [proj_pipeax]
processes:
  - id: delegation
    title: Поручения
    items: ledger/*.yaml
    norms:
      - {status: to_accept, max_hours: 24, label: "ждёт решения дольше суток"}
      - {status: [assigned, in_work, returned], stale_hours: 48, label: "без движения дольше 2 дней"}
  - id: inbox
    title: Заметки
    items: inbox/*.yaml
    norms:
      - {status: new, max_hours: 24, label: "не разобрана за сутки"}
  - id: todo
    title: Задачи владельца
    items: todo/*.yaml
    norms:
      - {due: true, label: "срок прошёл"}
  - id: pipeax-weekly
    title: "Pipeax: статусная презентация"
    items: recurring/pipeax-weekly/*.yaml
    cadence: {every: week, due: "sun 21:00", prefer: "fri 21:00"}
    norms:
      - {missing_period: true, label: "нет записи за неделю"}
`;

const NOW = Date.parse("2026-10-24T12:00:00+03:00");
const H = 3_600_000;
const at = (hoursAgo) => new Date(NOW - hoursAgo * H).toISOString();
const yaml = (fields) => Object.entries(fields).map(([key, value]) => `${key}: ${typeof value === "string" ? JSON.stringify(value) : JSON.stringify(value)}`).join("\n") + "\n";
const ledger = (id, status, history, extra = {}) => ({ path: `ledger/${id}.yaml`, content: yaml({ id, title: `Поручение ${id}`, asked_by: "owner", asked_at: history[0][0], project: "proj_bind", thread: "thr_x", status, history: history.map(([when, s]) => ({ at: when, status: s })), ...extra }) });
const item = (dir, id, status, history, extra = {}) => ({ path: `${dir}/${id}.yaml`, content: yaml({ id, title: `Элемент ${id}`, status, created_at: history[0][0], history: history.map(([when, s]) => ({ at: when, status: s })), ...extra }) });

test("processes.yaml: направления по приоритету, виды процессов, cadence и пояс", () => {
  const { config, errors } = parseProcessConfig(CONFIG);
  assert.deepEqual(errors, []);
  assert.equal(config.timezone, "Europe/Moscow");
  assert.deepEqual(config.directions.map((d) => d.id), ["northwind", "contoso"]);
  assert.equal(config.directions[0].goal, "MVP с полным циклом");
  assert.deepEqual(config.processes.map((p) => [p.id, p.kind, p.dir]), [
    ["delegation", "delegation", "ledger"], ["inbox", "generic", "inbox"], ["todo", "generic", "todo"], ["pipeax-weekly", "generic", "recurring/pipeax-weekly"],
  ]);
  assert.deepEqual(config.processes[3].cadence, { every: "week", due: { day: 6, hour: 21, minute: 0, text: "sun 21:00" }, prefer: { day: 4, hour: 21, minute: 0, text: "fri 21:00" } });
  assert.deepEqual(config.processes[0].norms[1], { kind: "stale_hours", hours: 48, statuses: ["assigned", "in_work", "returned"], label: "без движения дольше 2 дней" });
  assert.ok(isProcessBoardFile(CONFIG));
  assert.ok(!isProcessBoardFile("kind: plan\n"));
});

test("processes.yaml: ошибки формата называют поле, неверный норматив пропускается", () => {
  const bad = `kind: process-board
version: 2
timezone: Mars/Olympus
directions:
  - {id: a, title: A, projects: [proj_1]}
  - {id: b, title: B, projects: [proj_1]}
  - {title: без id}
processes:
  - id: inbox
    title: Заметки
    items: inbox/*.yaml
    norms:
      - {status: new, max_hours: 24, label: x, hours: 3}
      - {status: new, max_hours: 24}
      - {status: closed, max_hours: 24, label: x}
      - {max_hours: 24, label: x}
      - {missing_period: true, label: x}
      - {due: true, stale_hours: 3, label: x}
      - {status: new, max_hours: -1, label: x}
      - {due: true, label: годный}
  - id: calls
    title: Звонки
    items: ../calls/*.yaml
  - id: weekly
    title: Неделя
    items: recurring/weekly/*.yaml
    cadence: {every: month, due: "sun 21:00"}
`;
  const { config, errors } = parseProcessConfig(bad);
  const has = (pattern) => assert.ok(errors.some((e) => pattern.test(e)), `нет ошибки ${pattern}: ${errors.join(" | ")}`);
  has(/version должен быть 1/);
  has(/timezone должен быть часовым поясом IANA/);
  has(/проект proj_1 уже в направлении a/);
  has(/directions\[2\]: нужны id/);
  has(/norms\[0\]: неизвестное поле hours/);
  has(/norms\[1\]: нужен label/);
  has(/norms\[2\]: status – статусы процесса/);
  has(/norms\[3\]: max_hours требует status/);
  has(/norms\[4\]: missing_period без cadence/);
  has(/norms\[5\]: нужно ровно одно правило/);
  has(/norms\[6\]: max_hours – положительное число часов/);
  has(/calls: items – «каталог\/\*\.yaml»/);
  has(/weekly: cadence – \{every: week/);
  assert.equal(config.timezone, "UTC");
  assert.deepEqual(config.processes.find((p) => p.id === "inbox").norms, [{ kind: "due", statuses: null, label: "годный" }]);
  assert.ok(errors.every((e) => e.startsWith("processes.yaml: ")));
  assert.equal(parseProcessConfig("kind: plan\n").config, null);
  assert.match(parseProcessConfig("kind: [\n").errors[0], /^processes\.yaml: /);
});

test("время: пояс источника, дата без времени, недели ISO через границу года", () => {
  assert.equal(new Date(zonedTime("Europe/Moscow", 2026, 10, 25, 21, 0)).toISOString(), "2026-10-25T18:00:00.000Z");
  assert.equal(parseTime("2026-10-25T21:00:00", "Europe/Moscow"), Date.parse("2026-10-25T18:00:00Z"));
  assert.equal(parseTime("2026-10-25T21:00:00+03:00", "UTC"), Date.parse("2026-10-25T18:00:00Z"));
  assert.equal(parseTime("2026-10-25T21:00:00+0300", "UTC"), Date.parse("2026-10-25T18:00:00Z"));
  assert.equal(parseTime("2026-10-25", "Europe/Moscow", true), Date.parse("2026-10-25T20:59:59.999Z"));
  assert.equal(parseTime("2026-02-30", "UTC"), null);
  assert.equal(parseTime("вчера", "UTC"), null);
  assert.equal(isoWeek(2026, 10, 24), "2026-W43");
  assert.equal(isoWeek(2026, 12, 31), "2026-W53");
  assert.equal(isoWeek(2027, 1, 1), "2026-W53");
  assert.equal(isoWeek(2027, 1, 4), "2027-W01");
  assert.ok(validPeriod("2026-W53"));
  assert.ok(!validPeriod("2027-W53"));
  assert.ok(!validPeriod("2026-43"));
  assert.equal(shiftPeriod("2027-W01", -1), "2026-W53");
  assert.equal(periodTime("Europe/Moscow", "2026-W43", { day: 6, hour: 21, minute: 0 }), Date.parse("2026-10-25T18:00:00Z"));

  assert.equal(periodAt("Europe/Moscow", Date.parse("2026-10-25T20:30:00Z")), "2026-W43");
  assert.equal(periodAt("Europe/Moscow", Date.parse("2026-10-25T22:00:00Z")), "2026-W44");
});

test("элементы: колонки по статусам, вход в статус, поручения с asked_at и project", () => {
  const files = [
    ledger("a1", "assigned", [[at(10), "assigned"]]),
    ledger("a2", "returned", [[at(50), "assigned"], [at(40), "in_work"], [at(30), "to_accept"], [at(20), "returned"]]),
    ledger("a3", "to_accept", [[at(40), "assigned"], [at(35), "in_work"], [at(30), "to_accept"], [at(2), "to_accept"]]),
    ledger("a4", "accepted", [[at(30), "assigned"], [at(20), "in_work"], [at(10), "to_accept"], [at(5), "accepted"]]),
    item("inbox", "n1", "waiting_owner", [[at(5), "new"], [at(1), "waiting_owner"]], { direction: "contoso" }),
    item("inbox", "n2", "blocked", [[at(5), "new"], [at(1), "blocked"]]),
    { path: "inbox/README.md", content: "# не элемент" },
    { path: "other/x.yaml", content: "id: x\n" },
  ];
  const board = buildProcessBoard(CONFIG, files);
  assert.deepEqual(board.errors, []);
  const by = Object.fromEntries(board.items.map((i) => [i.id, i]));
  assert.deepEqual(board.items.map((i) => [i.id, i.column]), [
    ["n1", "waiting_owner"], ["n2", "blocked"], ["a1", "new"], ["a2", "in_work"], ["a3", "waiting_owner"], ["a4", "closed"],
  ]);
  assert.equal(by.a1.createdAt, NOW - 10 * H);
  assert.equal(by.a1.direction, "northwind");
  assert.equal(by.a1.project, "proj_bind");
  assert.equal(by.a1.thread, "thr_x");

  assert.equal(by.a3.statusSince, NOW - 30 * H);
  assert.equal(by.a3.lastAt, NOW - 2 * H);
  assert.equal(by.a4.closedAt, NOW - 5 * H);
  assert.equal(by.n1.direction, "contoso");
  assert.equal(by.n2.direction, null);
});

test("элементы: ошибки формата, элемент без статуса пропускается", () => {
  const files = [
    { path: "inbox/bad-yaml.yaml", content: "id: [\n" },
    { path: "inbox/list.yaml", content: "- 1\n" },
    item("inbox", "wrong-name", "new", [[at(1), "new"]], { id: "other" }),
    item("inbox", "no-status", "done-ish", [[at(1), "new"]]),
    item("inbox", "bad-time", "new", [["вчера", "new"]], { created_at: "вчера" }),
    item("inbox", "bad-due", "new", [[at(1), "new"]], { due: "к пятнице", direction: "mars" }),
    item("inbox", "mismatch", "in_work", [[at(3), "new"]]),
    item("recurring/pipeax-weekly", "2026-W43", "in_work", [[at(3), "new"], [at(2), "in_work"]], { period: "43" }),
  ];
  const board = buildProcessBoard(CONFIG, files);
  const has = (pattern) => assert.ok(board.errors.some((e) => pattern.test(e)), `нет ошибки ${pattern}: ${board.errors.join(" | ")}`);
  has(/^inbox\/bad-yaml\.yaml: /);
  has(/^inbox\/list\.yaml: корень YAML должен быть объектом/);
  has(/^inbox\/wrong-name\.yaml: id other не совпадает с именем файла/);
  has(/^inbox\/no-status\.yaml: неизвестный статус done-ish/);
  has(/^inbox\/bad-time\.yaml: created_at должен быть датой ISO/);
  has(/^inbox\/bad-due\.yaml: due должен быть датой ISO/);
  has(/^inbox\/bad-due\.yaml: неизвестное направление mars/);
  has(/^inbox\/mismatch\.yaml: status in_work не совпадает с последней записью history \(new\)/);
  has(/^recurring\/pipeax-weekly\/2026-W43\.yaml: period – неделя ISO/);
  assert.deepEqual(board.items.map((i) => i.id).sort(), ["2026-W43", "bad-due", "mismatch", "other"]);
});

test("нормативы: max_hours от входа в статус, stale_hours от последней записи, срок, cadence", () => {
  const board = buildProcessBoard(CONFIG, [
    ledger("late", "to_accept", [[at(40), "assigned"], [at(35), "in_work"], [at(30), "to_accept"], [at(2), "to_accept"]]),
    ledger("soon", "to_accept", [[at(30), "assigned"], [at(25), "in_work"], [at(20), "to_accept"]]),
    ledger("fresh", "in_work", [[at(60), "assigned"], [at(10), "in_work"]]),
    ledger("stale", "in_work", [[at(60), "assigned"], [at(50), "in_work"]]),
    item("todo", "due-past", "new", [[at(50), "new"]], { due: at(1) }),
    item("todo", "due-soon", "new", [[at(50), "new"]], { due: new Date(NOW + 5 * H).toISOString() }),
    item("todo", "due-day", "new", [[at(50), "new"]], { due: "2026-10-24" }),
    item("todo", "no-due", "new", [[at(50), "new"]]),
    item("todo", "done", "done", [[at(50), "new"], [at(2), "done"]], { due: at(10) }),
    item("recurring/pipeax-weekly", "2026-W43", "in_work", [[at(3), "new"], [at(2), "in_work"]], { period: "2026-W43" }),
  ]);
  const { config } = board;
  const norm = (id) => { const found = board.items.find((i) => i.id === id); return itemNorm(found, config.processes.find((p) => p.id === found.processId), config.timezone, NOW); };
  assert.deepEqual(norm("late"), { state: "breached", label: "ждёт решения дольше суток", deadline: NOW - 6 * H });
  assert.equal(norm("soon").state, "soon");
  assert.equal(norm("fresh").state, "ok");
  assert.deepEqual(norm("stale"), { state: "breached", label: "без движения дольше 2 дней", deadline: NOW - 2 * H });
  assert.equal(norm("due-past").state, "breached");
  assert.equal(norm("due-soon").state, "soon");

  assert.deepEqual(norm("due-day"), { state: "soon", label: "срок прошёл", deadline: Date.parse("2026-10-24T20:59:59.999Z") });
  assert.equal(norm("no-due"), null);
  assert.equal(norm("done"), null);
  assert.deepEqual(norm("2026-W43"), { state: "soon", label: "нет записи за неделю", deadline: Date.parse("2026-10-25T18:00:00Z") });

  const monday = Date.parse("2026-10-26T09:00:00+03:00");
  const w43 = board.items.find((i) => i.id === "2026-W43");
  assert.equal(itemNorm(w43, config.processes[3], config.timezone, monday).state, "breached");
});

test("нет записи периода: только текущая неделя (§3), прошлая – забота «Недели»", () => {
  const empty = buildProcessBoard(CONFIG, []);
  assert.deepEqual(missingPeriods(empty, NOW).map((gap) => [gap.period, gap.norm.state]), [["2026-W43", "soon"]]);
  const withCurrent = buildProcessBoard(CONFIG, [item("recurring/pipeax-weekly", "2026-W43", "new", [[at(3), "new"]], { period: "2026-W43" })]);
  assert.deepEqual(missingPeriods(withCurrent, NOW), []);

  const monday = Date.parse("2026-10-26T09:00:00+03:00");
  assert.deepEqual(missingPeriods(withCurrent, monday).map((gap) => [gap.period, gap.norm.state]), [["2026-W44", "ok"]]);

  assert.deepEqual(weekView(withCurrent, NOW).recurring.map((r) => [r.period, r.state]), [["2026-W43", "open"]]);
});

test("«Поток»: колонки, дорожки направлений, закрытое за 7 дней, нарушенное первым", () => {
  const board = buildProcessBoard(CONFIG, [
    ledger("old-closed", "accepted", [[at(400), "assigned"], [at(300), "in_work"], [at(250), "to_accept"], [at(200), "accepted"]]),
    ledger("closed", "accepted", [[at(40), "assigned"], [at(30), "in_work"], [at(20), "to_accept"], [at(10), "accepted"]]),
    ledger("waiting", "to_accept", [[at(40), "assigned"], [at(35), "in_work"], [at(30), "to_accept"]]),
    item("inbox", "fresh", "new", [[at(1), "new"]]),
    item("inbox", "old", "new", [[at(30), "new"]], { direction: "contoso" }),
    item("recurring/pipeax-weekly", "2026-W43", "in_work", [[at(3), "new"], [at(2), "in_work"]], { period: "2026-W43", direction: "contoso" }),
  ]);
  const flow = flowView(board, NOW);
  assert.deepEqual(flow.columns.map((c) => [c.id, c.count]), [["new", 2], ["in_work", 1], ["waiting_owner", 1], ["blocked", 0], ["closed", 1]]);
  assert.deepEqual(flow.lanes.map((l) => [l.id, l.title, l.count]), [["northwind", "Northwind", 2], ["contoso", "CONTOSO", 2], [null, "Без направления", 1]]);
  assert.deepEqual(flow.cards.filter((c) => c.column === "new").map((c) => [c.id, c.norm?.state ?? null]), [["old", "breached"], ["fresh", "ok"]]);
  assert.deepEqual(flow.totals, { open: 4, waitingOwner: 1, breached: 2, soon: 1, closed: 1 });

  const missing = flowView(buildProcessBoard(CONFIG, []), NOW).cards[0];
  assert.deepEqual([missing.title, missing.processTitle, missing.column, missing.missing, missing.norm.state, missing.due],
    ["Нет записи за 2026-W43", "Pipeax: статусная презентация", "new", true, "soon", "2026-10-25T18:00:00.000Z"]);
  const waiting = flow.cards.find((c) => c.id === "waiting");
  assert.equal(waiting.ageHours, 40);
  assert.equal(waiting.statusHours, 30);
  assert.deepEqual(waiting.links, { thread: "thr_x", project: "proj_bind", file: null });
  assert.deepEqual(flow.processes.map((p) => [p.id, p.open]), [["delegation", 1], ["inbox", 2], ["todo", 0], ["pipeax-weekly", 1]]);
});

test("«Неделя»: закрыто по процессам и направлениям, нарушения из истории, регулярные обязательства", () => {
  const board = buildProcessBoard(CONFIG, [

    ledger("accepted-late", "accepted", [[at(80), "assigned"], [at(70), "in_work"], [at(60), "to_accept"], [at(30), "accepted"]]),
    ledger("cancelled", "cancelled", [[at(20), "assigned"], [at(10), "cancelled"]]),
    item("inbox", "note-done", "done", [[at(20), "new"], [at(10), "done"]], { direction: "contoso" }),
    item("inbox", "note-open", "new", [[at(30), "new"]]),
    item("todo", "past-due", "in_work", [[at(100), "new"], [at(90), "in_work"]], { due: at(48) }),
    item("recurring/pipeax-weekly", "2026-W42", "done", [[at(170), "new"], [at(150), "done"]], { period: "2026-W42" }),
    item("recurring/pipeax-weekly", "2026-W43", "in_work", [[at(3), "new"], [at(2), "in_work"]], { period: "2026-W43" }),
  ]);
  const week = weekView(board, NOW);
  assert.equal(week.period, "2026-W43");
  assert.equal(week.closed.total, 3);
  assert.deepEqual(week.closed.byProcess.map((p) => [p.id, p.count]), [["delegation", 1], ["inbox", 1], ["todo", 0], ["pipeax-weekly", 1]]);
  assert.deepEqual(week.closed.byDirection.map((d) => [d.id, d.count]), [["northwind", 1], ["contoso", 1], [null, 1]]);
  const violations = week.violations.map((v) => [v.itemId, v.label, v.resolved]);
  assert.deepEqual(violations.sort(), [
    ["accepted-late", "ждёт решения дольше суток", true],
    ["note-open", "не разобрана за сутки", false],
    ["past-due", "срок прошёл", false],
  ].sort());

  assert.deepEqual(week.recurring.map((r) => [r.period, r.state]), [["2026-W42", "done"], ["2026-W43", "open"]]);
  assert.deepEqual(week.directions.map((d) => [d.id, d.goal, d.closed, d.open]), [["northwind", "MVP с полным циклом", 1, 0], ["contoso", null, 1, 0], [null, null, 1, 3]]);

  const monday = weekView(board, Date.parse("2026-10-26T09:00:00+03:00"));
  assert.deepEqual(monday.recurring.map((r) => [r.period, r.state]), [["2026-W43", "overdue"], ["2026-W44", "missing"]]);
  assert.ok(monday.violations.some((v) => v.itemId === "2026-W43" && v.label === "нет записи за неделю" && !v.resolved));
});

const PASSED = "cutoff:\n  requirements: passed\n  security: passed\n  code-quality: passed\n  data-consistency: passed\n  docs-drift: passed\n";

const planOf = (waves) => buildPlan([
  { path: "plan/releases/R1.yaml", content: "release: R1\nstart_date: 2026-09-01\n" },
  ...waves.flatMap(([id, epics, extra = "", demo = "pending"]) => [
    { path: `plan/waves/${id}.yaml`, content: `wave: ${id}\nrelease: R1\nsummary: Волна ${id}\ndepends_on: []\ndemo: ${demo}\n${extra}` },
    ...epics.map(([epic, status, tasks = ""]) => ({ path: `epics/${epic}.yaml`, content: `epic: ${epic}\nsummary: ${epic}\nwave: ${id}\nstream: S\nstatus: ${status}\n${tasks}` })),
  ]),
], { today: "2026-10-24" });

test("«Портфель»: направления по приоритету, «Без направления», «Не под контролем», поручения по проекту", () => {
  const board = buildProcessBoard(CONFIG, [
    ledger("o1", "to_accept", [[at(40), "assigned"], [at(35), "in_work"], [at(30), "to_accept"]]),
    ledger("o2", "in_work", [[at(4), "assigned"], [at(3), "in_work"]], { project: "proj_fleet" }),
    ledger("o3", "accepted", [[at(4), "assigned"], [at(3), "in_work"], [at(2), "to_accept"], [at(1), "accepted"]]),
    ledger("o4", "assigned", [[at(1), "assigned"]], { project: "proj_gone" }),
    item("inbox", "n1", "new", [[at(30), "new"]]),
  ]);
  const human = "tasks:\n  - id: T1\n    title: доступ\n    status: blocked\n    blocked_reason: 'needs-human: доступ'\n";
  const projects = [
    { id: "proj_fleet", name: "fleet", state: "plan", reason: null, lastActivity: null,
      plan: planOf([["W-01", [["EP-1", "done"]], `target_week: 1\n${PASSED}`, "passed"], ["W-02", [["EP-2", "in_progress", human], ["EP-3", "pending"]], "target_week: 2\n"]]) },
    { id: "proj_bind", name: "bind", state: "plan", reason: null, lastActivity: { at: NOW - 2 * H, threadId: "thr_1", title: "Тред" },
      plan: planOf([["W-01", [["EP-1", "in_progress", "tasks:\n  - id: T1\n    title: a\n    status: in_progress\n"]]]]) },
    { id: "proj_operations", name: "operations", state: "process", reason: null, lastActivity: null, plan: planOf([]) },
    { id: "proj_misc", name: "misc", state: "plan", reason: null, lastActivity: null, plan: planOf([["W-01", [["EP-1", "pending"]]]]) },
    { id: "proj_err", name: "broken", state: "error", reason: "машина не ответила", lastActivity: null, plan: null },
    { id: "proj_pipeax", name: "pipeax", state: "none", reason: "План не найден", lastActivity: { at: NOW - 30 * H, threadId: "thr_2", title: "x" }, plan: null },
    { id: "proj_old", name: "old", state: "none", reason: "План не найден", lastActivity: { at: NOW - 300 * H, threadId: "thr_3", title: "y" }, plan: null },
  ];
  const view = portfolioView(board, projects, NOW, "proj_operations");
  assert.deepEqual(view.groups.map((g) => [g.id, g.title, g.rows.map((r) => r.projectId)]), [
    ["northwind", "Northwind", ["proj_bind", "proj_fleet"]],
    [null, "Без направления", ["proj_err", "proj_misc", "proj_operations"]],
  ]);
  assert.deepEqual(view.uncontrolled.map((r) => [r.projectId, r.direction]), [["proj_pipeax", "contoso"], ["proj_old", null]]);
  const fleet = view.groups[0].rows[1];
  assert.equal(fleet.wave.id, "W-02");
  assert.equal(fleet.wave.status, "требует внимания");
  assert.deepEqual([fleet.wave.done, fleet.wave.total], [0, 2]);
  assert.equal(fleet.humanBlocked, 1);

  assert.equal(fleet.lateDays, 40);
  assert.equal(fleet.wave.lateDays, 40);
  assert.equal(fleet.openWaves, 1);
  assert.deepEqual(fleet.orders, { open: 1, waitingOwner: 0, breached: 0, items: [fleet.orders.items[0]] });
  assert.equal(fleet.orders.items[0].id, "o2");
  const bind = view.groups[0].rows[0];
  assert.deepEqual([bind.orders.open, bind.orders.waitingOwner, bind.orders.breached], [1, 1, 1]);
  assert.equal(bind.lastActivity.at, new Date(NOW - 2 * H).toISOString());
  assert.equal(bind.wave.status, "в работе");
  const operations = view.groups[1].rows.find((r) => r.projectId === "proj_operations");

  assert.deepEqual(operations.flow, { open: 5, waitingOwner: 1, breached: 2 });
  assert.equal(operations.wave, null);
  assert.equal(view.groups[1].rows.find((r) => r.projectId === "proj_misc").wave.status, "разложена, не начата");
  assert.deepEqual(view.unknownProjects, []);
  assert.deepEqual(view.orphanOrders.map((o) => [o.id, o.project]), [["o4", "proj_gone"]]);
  assert.deepEqual(view.totals, { projects: 7, controlled: 5, uncontrolled: 2, blocked: 1, humanBlocked: 1, late: 1, openOrders: 3, ordersWaiting: 1, ordersBreached: 1 });
});

test("«Портфель»: проект направления, которого нет в bb, назван", () => {
  const view = portfolioView(buildProcessBoard(CONFIG, []), [], NOW);
  assert.deepEqual(view.unknownProjects, [{ id: "proj_bind", direction: "northwind" }, { id: "proj_fleet", direction: "northwind" }, { id: "proj_pipeax", direction: "contoso" }]);
  assert.deepEqual(view.groups, []);
});

test("волна «Дальше» – та же, что на доске «Плана»", () => {
  const plan = planOf([["W-01", [["EP-1", "in_progress", "tasks:\n  - id: T1\n    title: a\n    status: in_progress\n"]]], ["W-02", [["EP-2", "done"]]]]);
  assert.equal(attentionWave(plan).id, "W-02");
  assert.equal(attentionWave(planOf([])), undefined);
});
