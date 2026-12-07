

import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (error) { if (specifier.startsWith(".") && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context); throw error; }
}`));
const { default: plugin } = await import("../server.ts");

const CONFIG = `kind: process-board
version: 1
timezone: Europe/Moscow
directions:
  - {id: tools, title: Инструменты, projects: [proj_plan, proj_operations]}
processes:
  - id: delegation
    title: Поручения
    items: ledger/*.yaml
    norms:
      - {status: to_accept, max_hours: 24, label: "ждёт решения дольше суток"}
  - id: inbox
    title: Заметки
    items: inbox/*.yaml
`;
const recent = new Date(Date.now() - 3_600_000).toISOString();
const FILES = {
  "/k/processes.yaml": CONFIG,
  "/k/ledger/o1.yaml": `id: o1\ntitle: Поручение\nasked_at: ${recent}\nproject: proj_plan\nthread: thr_1\nstatus: in_work\nhistory:\n  - {at: ${recent}, status: assigned}\n  - {at: ${recent}, status: in_work}\n`,
  "/k/ledger/README.md": "# журнал",
  "/p/plan/releases/R1.yaml": "release: R1\n",
  "/p/plan/waves/W-01.yaml": "wave: W-01\nrelease: R1\nsummary: Первая\ndepends_on: []\ndemo: pending\n",
  "/p/epics/EP-001.yaml": "epic: EP-001\nsummary: Эпик\nwave: W-01\nstream: S\nstatus: in_progress\ntasks:\n  - id: EP-001-T01\n    title: a\n    status: in_progress\n",
  "/n/README.md": "без плана",
};
const missing = (p) => new Error(`HTTP 404: Path does not exist: ${p}`);
function fakeBb() {
  const kv = new Map();
  const captured = {};
  const bb = {
    sdk: {
      projects: { list: async () => [
        { id: "proj_operations", name: "operations", kind: "standard", sources: [{ hostId: "h1", path: "/k", isDefault: true }] },
        { id: "proj_plan", name: "plan", kind: "standard", sources: [{ hostId: "h1", path: "/p", isDefault: true }] },
        { id: "proj_none", name: "none", kind: "standard", sources: [{ hostId: "h1", path: "/n", isDefault: true }] },
        { id: "proj_personal", name: "personal", kind: "personal", sources: [] },
      ] },
      hosts: { list: async () => [{ id: "h1", name: "primary", status: "connected" }] },
      files: {
        listPaths: async ({ path }) => {
          const paths = Object.keys(FILES).filter((file) => file.startsWith(`${path}/`));
          if (!paths.length) throw missing(path);
          return { paths: paths.map((file) => ({ kind: "file", path: file })), truncated: false };
        },
        read: async ({ path }) => { if (!(path in FILES)) throw missing(path); return { content: FILES[path], contentEncoding: "utf8" }; },
      },
      threads: { list: async ({ projectId }) => projectId === "proj_plan" ? [{ id: "thr_old", updatedAt: 1000, title: "старый" }, { id: "thr_new", updatedAt: Date.now() - 60_000, title: "свежий" }] : [] },
    },
    storage: { kv: { get: async (key) => kv.get(key) ?? null, set: async (key, value) => void kv.set(key, value), delete: async (key) => void kv.delete(key) } },
    rpc: { register: (_contract, handlers) => { captured.rpc = handlers; } },
    cli: { register: (definition) => { captured.cli = definition; } },
  };
  return { bb, kv, captured };
}

test("корень с processes.yaml – план: plan_get без волн и с processes, копия не «без плана»", async () => {
  const { bb, captured } = fakeBb();
  await plugin(bb);
  const operations = await captured.rpc.plan_get({ projectId: "proj_operations" });
  assert.equal(operations.processes, true);
  assert.equal(operations.rootPath, "/k");
  assert.deepEqual(operations.plan.waves, []);
  assert.deepEqual(operations.plan.errors, []);
  const plan = await captured.rpc.plan_get({ projectId: "proj_plan" });
  assert.equal(plan.processes, false);
  assert.equal(plan.plan.waves.length, 1);
  await assert.rejects(captured.rpc.plan_get({ projectId: "proj_none" }), /План не найден в \/n/);
  const sources = await captured.rpc.plan_sources({ projectId: "proj_operations" });
  assert.deepEqual(sources.sources.map((source) => [source.planRoot, source.problem]), [["/k", null]]);
});

test("выбор копии хранится прежним видом { hostId, rootPath }", async () => {
  const { bb, kv, captured } = fakeBb();
  await plugin(bb);
  await captured.rpc.plan_set_source({ projectId: "proj_operations", hostId: "h1", path: "/k" });
  assert.deepEqual(kv.get("source:proj_operations"), { hostId: "h1", rootPath: "/k" });
});

test("process_portfolio: направления, «Не под контролем», поручения и активность тредов", async () => {
  const { bb, captured } = fakeBb();
  await plugin(bb);
  const { portfolio, projectName, rootPath } = await captured.rpc.process_portfolio({ projectId: "proj_operations" });
  assert.equal(projectName, "operations");
  assert.equal(rootPath, "/k");
  assert.deepEqual(portfolio.groups.map((group) => [group.title, group.rows.map((row) => [row.projectId, row.state])]), [["Инструменты", [["proj_plan", "plan"], ["proj_operations", "process"]]]]);
  assert.deepEqual(portfolio.uncontrolled.map((row) => [row.projectId, row.state]), [["proj_none", "none"]]);
  const plan = portfolio.groups[0].rows[0];
  assert.equal(plan.wave.id, "W-01");
  assert.equal(plan.orders.open, 1);
  assert.equal(plan.lastActivity.threadId, "thr_new");
  assert.deepEqual(portfolio.groups[0].rows[1].flow, { open: 1, waitingOwner: 0, breached: 0 });

  assert.deepEqual(portfolio.errors, ["inbox/: каталога нет"]);
  await assert.rejects(captured.rpc.process_portfolio({ projectId: "proj_plan" }), /нет processes\.yaml/);
});

test("CLI: portfolio, flow, week – проект режима процессов по умолчанию, текст и --json", async () => {
  const { bb, captured } = fakeBb();
  await plugin(bb);
  const run = (argv, context = {}) => captured.cli.run(argv, context);
  const names = captured.cli.commands.map((command) => command.name);
  for (const name of ["portfolio", "flow", "week"]) assert.ok(names.includes(name));
  const portfolio = await run(["portfolio"]);
  assert.equal(portfolio.exitCode, 0, portfolio.stderr);
  assert.match(portfolio.stdout, /^Портфель operations: проектов 3, под контролем 2, не под контролем 1/);
  assert.match(portfolio.stdout, /Не под контролем \(нет плана\)\n {2}none \(proj_none\)/);
  const flow = await run(["flow", "--json"], { projectId: "proj_plan" });
  assert.equal(flow.exitCode, 0, flow.stderr);
  const parsed = JSON.parse(flow.stdout);
  assert.equal(parsed.projectId, "proj_operations");
  assert.deepEqual(parsed.flow.cards.map((card) => [card.id, card.column]), [["o1", "in_work"]]);
  const week = await run(["week", "proj_operations"]);
  assert.equal(week.exitCode, 0, week.stderr);
  assert.match(week.stdout, /^Неделя operations: .* закрыто 0, нарушений нормативов 0/);
  const wrong = await run(["flow", "proj_plan"]);
  assert.equal(wrong.exitCode, 1);
  assert.match(wrong.stderr, /нет processes\.yaml с kind: process-board/);
});
