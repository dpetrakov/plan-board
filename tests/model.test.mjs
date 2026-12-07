import assert from "node:assert/strict";
import test from "node:test";
import { buildPlan } from "../model.ts";

const release = { path: "plan/releases/R0.yaml", content: "release: R0\n" };
const wave = (id, demo, deps = "[]") => ({
  path: `plan/waves/${id}.yaml`,
  content: `wave: ${id}\nrelease: R0\nsummary: Wave ${id}\ndepends_on: ${deps}\ndemo: ${demo}\ncutoff:\n  requirements: passed\n  security: waived\n  code-quality: passed\n  data-consistency: passed\n  docs-drift: passed\n`,
});
const archivedEpic = {
  path: "epics/archive/EP-001.yaml",
  content: "epic: EP-001\nsummary: Finished\nstatus: done\nwave: W-01\nstream: S-core\ntasks:\n  - id: EP-001-T1\n    title: Check result\n    status: done\nrelease_gate:\n  verdict: ready\n",
};

test("archived epics count while the wave waits for its demonstration", () => {
  const plan = buildPlan([release, wave("W-01", "pending"), wave("W-02", "pending", "[W-01]"), archivedEpic]);
  const first = plan.waves[0];
  assert.equal(first.status, "ждёт отсечки");
  assert.equal(first.done, 1);
  assert.equal(first.archived, 1);
  assert.equal(plan.releases[0].doneEpics, 1);
  assert.deepEqual(plan.waves[1].waitingFor, ["W-01"]);
  assert.equal(first.epics[0].tasks[0].line, 7);
  assert.deepEqual(plan.errors, []);
});

test("a passed demonstration closes the predecessor wave", () => {
  const plan = buildPlan([release, wave("W-02", "pending", "[W-01]"), archivedEpic, wave("W-01", "passed")]);
  assert.deepEqual(plan.waves.map((item) => item.id), ["W-01", "W-02"]);
  assert.equal(plan.waves[0].status, "закрыта");
  assert.deepEqual(plan.waves[1].waitingFor, []);
});

test("unfinished work in the archive is reported", () => {
  const bad = { ...archivedEpic, content: archivedEpic.content.replace("status: done", "status: pending") };
  const plan = buildPlan([release, wave("W-01", "passed"), bad]);
  assert.match(plan.errors[0], /архивный эпик не закрыт/);
  assert.equal(plan.waves[0].archived, 1);
});

test("an epic is blocked for display when every remaining task is blocked", () => {
  const epic = {
    path: "epics/EP-001.yaml",
    content: "epic: EP-001\nsummary: Waiting for a person\nstatus: in_progress\nwave: W-00\nstream: S-core\ntasks:\n  - id: EP-001-T1\n    title: Built\n    status: done\n  - id: EP-001-T2\n    title: Deploy\n    status: blocked\n    blocked_reason: 'needs-human: access to server'\n",
  };
  const plan = buildPlan([release, wave("W-00", "pending"), epic]);
  assert.equal(plan.waves[0].status, "заблокирована");
  assert.equal(plan.waves[0].blocked, 1);
  assert.equal(plan.waves[0].epics[0].status, "in_progress");
  assert.equal(plan.waves[0].epics[0].displayStatus, "blocked");
  assert.equal(plan.waves[0].epics[0].tasks[1].blockedReason, "needs-human: access to server");

  const stillActionable = { ...epic, content: epic.content.replace("    status: done", "    status: pending") };
  const activePlan = buildPlan([release, wave("W-00", "pending"), stillActionable]);
  assert.equal(activePlan.waves[0].status, "требует внимания");
  assert.equal(activePlan.waves[0].actionable, 1);
  assert.equal(activePlan.waves[0].humanBlocked, 1);
  assert.equal(activePlan.waves[0].epics[0].displayStatus, "warning");
});

test("a human blocker warns while another epic is actionable", () => {
  const blocked = {
    path: "epics/EP-002.yaml",
    content: "epic: EP-002\nsummary: Waiting\nstatus: blocked\nblocked_reason: 'needs-human: approve'\nwave: W-01\nstream: S-core\n",
  };
  const ready = {
    path: "epics/EP-003.yaml",
    content: "epic: EP-003\nsummary: Ready\nstatus: pending\nwave: W-01\nstream: S-core\n",
  };
  const plan = buildPlan([release, wave("W-01", "pending"), blocked, ready]);
  assert.equal(plan.waves[0].status, "требует внимания");
  assert.equal(plan.waves[0].humanBlocked, 1);
  assert.equal(plan.waves[0].actionable, 1);

  const gated = { ...ready, content: ready.content.concat("depends_on: [EP-002]\n") };
  const blockedPlan = buildPlan([release, wave("W-01", "pending"), blocked, gated]);
  assert.equal(blockedPlan.waves[0].status, "заблокирована");
  assert.equal(blockedPlan.waves[0].actionable, 0);

  const noAvailableTask = { ...ready, content: ready.content.concat("tasks:\n  - id: EP-003-T1\n    title: Approval\n    status: blocked\n    blocked_reason: 'needs-human: approve'\n") };
  const noAvailablePlan = buildPlan([release, wave("W-01", "pending"), blocked, noAvailableTask]);
  assert.equal(noAvailablePlan.waves[0].status, "заблокирована");
  assert.equal(noAvailablePlan.waves[0].actionable, 0);
});

test("non-human blockers and completed tasks do not create a false warning", () => {
  const epic = {
    path: "epics/EP-004.yaml",
    content: "epic: EP-004\nsummary: Gate ready\nstatus: in_progress\nwave: W-01\nstream: S-core\ntasks:\n  - id: EP-004-T1\n    title: Built\n    status: done\n  - id: EP-004-T2\n    title: External wait\n    status: blocked\n    blocked_reason: 'external: vendor'\n",
  };
  const ready = {
    path: "epics/EP-005.yaml",
    content: "epic: EP-005\nsummary: Ready\nstatus: pending\nwave: W-01\nstream: S-core\n",
  };
  const plan = buildPlan([release, wave("W-01", "pending"), epic, ready]);
  assert.equal(plan.waves[0].status, "в работе");
  assert.equal(plan.waves[0].humanBlocked, 0);
  assert.equal(plan.waves[0].epics[0].displayStatus, "blocked");
  const gate = { ...epic, content: epic.content.replace("    status: blocked\n    blocked_reason: 'external: vendor'", "    status: done") };
  const gatePlan = buildPlan([release, wave("W-01", "pending"), gate]);
  assert.equal(gatePlan.waves[0].actionable, 1);
  assert.equal(gatePlan.waves[0].status, "в работе");
});

test("work already started remains actionable across an open dependency", () => {
  const predecessor = {
    path: "epics/EP-001.yaml",
    content: "epic: EP-001\nsummary: Human wait\nstatus: blocked\nblocked_reason: 'needs-human: approval'\nwave: W-01\nstream: S-core\n",
  };
  const started = {
    path: "epics/EP-002.yaml",
    content: "epic: EP-002\nsummary: Parallel implementation\nstatus: in_progress\nwave: W-01\nstream: S-core\ndepends_on: [EP-001]\ntasks:\n  - id: EP-002-T1\n    title: Work\n    status: pending\n",
  };
  const plan = buildPlan([release, wave("W-01", "pending"), predecessor, started]);
  assert.equal(plan.waves[0].status, "требует внимания");
  assert.equal(plan.waves[0].actionable, 1);

  const tasksDone = { ...started, content: started.content.replace("    status: pending", "    status: done") };
  const gatedPlan = buildPlan([release, wave("W-01", "pending"), predecessor, tasksDone]);
  assert.equal(gatedPlan.waves[0].status, "заблокирована");
  assert.equal(gatedPlan.waves[0].actionable, 0);
});

test("W-06b: a repeated projection reuses parsed files and still follows a changed file", () => {
  const wave = (status) => ({ path: "plan/waves/W-1.yaml", content: `wave: W-1\nsummary: Волна\nrelease: R1\ndepends_on: []\ncutoff:\n  requirements: ${status}\n` });
  const release = { path: "plan/releases/R1.yaml", content: "release: R1\nsummary: Релиз\n" };
  const epic = { path: "epics/EP-1.yaml", content: "epic: EP-1\nsummary: Эпик\nwave: W-1\nstatus: pending\ntasks: []\n" };
  const first = buildPlan([release, wave("pending"), epic]);
  assert.deepEqual(buildPlan([release, wave("pending"), epic]), first, "the same files give the same projection");
  assert.equal(buildPlan([release, wave("passed"), epic]).waves[0].cutoff.requirements, "passed", "a changed file is parsed again");
  assert.match(buildPlan([release, { path: "epics/EP-2.yaml", content: "epic: [\n" }]).errors.join(" "), /epics\/EP-2.yaml/, "a broken file still reports its error");
  assert.match(buildPlan([release, { path: "epics/EP-2.yaml", content: "epic: [\n" }]).errors.join(" "), /epics\/EP-2.yaml/, "and again from the cache");
});
