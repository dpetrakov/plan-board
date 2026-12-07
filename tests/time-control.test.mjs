import assert from "node:assert/strict";
import test from "node:test";
import { buildPlan, localIsoDate, waveDueDate, waveLateDays } from "../model.ts";

const release = (extra = "") => ({ path: "plan/releases/R0.yaml", content: `release: R0\n${extra}` });
const gates = "cutoff:\n  requirements: passed\n  security: waived\n  code-quality: passed\n  data-consistency: passed\n  docs-drift: passed\n";
const wave = (id, extra = "", demo = "pending") => ({
  path: `plan/waves/${id}.yaml`,
  content: `wave: ${id}\nrelease: R0\nsummary: Wave ${id}\ndepends_on: []\ndemo: ${demo}\n${gates}${extra}`,
});
const doneEpic = {
  path: "epics/archive/EP-001.yaml",
  content: "epic: EP-001\nsummary: Finished\nstatus: done\nwave: W-01\nstream: S-core\ntasks:\n  - id: EP-001-T1\n    title: Done\n    status: done\nrelease_gate:\n  verdict: ready\n",
};
const pendingEpic = {
  path: "epics/EP-002.yaml",
  content: "epic: EP-002\nsummary: Open\nstatus: pending\nwave: W-01\nstream: S-core\n",
};

test("time control: the due date is the last day of the target week", () => {
  assert.equal(waveDueDate("2026-11-02", 1), "2026-11-08");
  assert.equal(waveDueDate("2026-11-02", 3), "2026-11-22");
  assert.equal(waveDueDate("2026-12-28", 1), "2027-01-03", "across a year");
  assert.equal(waveDueDate(null, 3), null);
  assert.equal(waveDueDate("2026-11-02", null), null);
});

test("time control: lag counts days after the due date only for an open wave", () => {
  assert.equal(waveLateDays("2026-11-15", false, "2026-11-15"), 0, "the due day itself is on time");
  assert.equal(waveLateDays("2026-11-15", false, "2026-11-19"), 4);
  assert.equal(waveLateDays("2026-11-15", true, "2026-11-19"), 0, "a closed wave is never late");
  assert.equal(waveLateDays(null, false, "2026-11-19"), 0);
  assert.match(localIsoDate(new Date(2026, 0, 5, 23, 30)), /^2026-01-05$/);
});

test("time control: fields are parsed and derived into the projection", () => {
  const plan = buildPlan([
    release("start_date: 2026-11-02\n"),
    wave("W-01", "target_week: 2\nappetite_days: 8\ncut_first:\n  - экспорт PDF\n  - тёмная тема\n"),
    pendingEpic,
  ], { today: "2026-11-19" });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.releases[0].startDate, "2026-11-02");
  const [first] = plan.waves;
  assert.equal(first.targetWeek, 2);
  assert.equal(first.appetiteDays, 8);
  assert.deepEqual(first.cutFirst, ["экспорт PDF", "тёмная тема"]);
  assert.equal(first.dueDate, "2026-11-15");
  assert.equal(first.lateDays, 4);

  const onTime = buildPlan([release("start_date: 2026-11-02\n"), wave("W-01", "target_week: 2\n"), pendingEpic], { today: "2026-11-15" });
  assert.equal(onTime.waves[0].lateDays, 0);
});

test("time control: a closed wave is not late; one waiting for its gate is", () => {
  const files = (demo) => [release("start_date: 2026-11-02\n"), wave("W-01", "target_week: 1\n", demo), doneEpic];
  const closed = buildPlan(files("passed"), { today: "2026-12-01" }).waves[0];
  assert.equal(closed.status, "закрыта");
  assert.equal(closed.dueDate, "2026-11-08");
  assert.equal(closed.lateDays, 0);
  const review = buildPlan(files("pending"), { today: "2026-12-01" }).waves[0];
  assert.equal(review.status, "ждёт отсечки");
  assert.equal(review.lateDays, 23);
});

test("time control: without a start date only the week is known", () => {
  const plan = buildPlan([release(), wave("W-01", "target_week: 3\n"), pendingEpic], { today: "2030-01-01" });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.releases[0].startDate, null);
  assert.equal(plan.waves[0].targetWeek, 3);
  assert.equal(plan.waves[0].dueDate, null);
  assert.equal(plan.waves[0].lateDays, 0);
});

test("time control: absent and null fields give no errors", () => {
  const plan = buildPlan([release("start_date: null\n"), wave("W-01", "target_week: ~\nappetite_days: null\ncut_first: null\n"), wave("W-02"), pendingEpic]);
  assert.deepEqual(plan.errors, []);
  for (const item of plan.waves) {
    assert.equal(item.targetWeek, null);
    assert.equal(item.appetiteDays, null);
    assert.deepEqual(item.cutFirst, []);
    assert.equal(item.dueDate, null);
    assert.equal(item.lateDays, 0);
  }
});

test("time control: wrong types are reported as plan errors", () => {
  const plan = buildPlan([
    release("start_date: 15.11.2026\n"),
    wave("W-01", "target_week: 2.5\nappetite_days: '8'\ncut_first: экспорт\n"),
    wave("W-02", "target_week: 0\nappetite_days: -1\ncut_first:\n  - 3\n"),
    { path: "plan/releases/R1.yaml", content: "release: R1\nstart_date: 2026-02-30\n" },
    pendingEpic,
  ], { today: "2026-11-19" });
  assert.deepEqual(plan.errors, [
    "plan/releases/R0.yaml: start_date должен быть датой YYYY-MM-DD",
    "plan/waves/W-01.yaml: target_week должен быть целым числом не меньше 1",
    "plan/waves/W-01.yaml: appetite_days должен быть целым числом не меньше 1",
    "plan/waves/W-01.yaml: cut_first должен быть списком строк",
    "plan/waves/W-02.yaml: target_week должен быть целым числом не меньше 1",
    "plan/waves/W-02.yaml: appetite_days должен быть целым числом не меньше 1",
    "plan/waves/W-02.yaml: cut_first должен быть списком строк",
    "plan/releases/R1.yaml: start_date должен быть датой YYYY-MM-DD",
  ]);
  assert.equal(plan.releases[0].startDate, null);
  assert.equal(plan.waves[0].targetWeek, null);
  assert.deepEqual(plan.waves[0].cutFirst, []);
  assert.equal(plan.waves[0].dueDate, null);
});
