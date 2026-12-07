import assert from "node:assert/strict";
import test from "node:test";
import { buildPlan } from "../model.ts";
import { classifyReadFailure, goneText, lineInContent, locatePlanObject, refFromTarget } from "../lib/plan-locate.ts";

// EP-035-T03: the file tab finds its wave, epic or task again after the file moved (epics/archive/, a renamed wave).
const release = { path: "plan/releases/R0.yaml", content: "release: R0\n" };
const wave = (id, path = `plan/waves/${id}.yaml`) => ({ path, content: `wave: ${id}\nrelease: R0\nsummary: Wave ${id}\ndepends_on: []\ndemo: pending\n` });
const epicContent = (status, gate = "") => [
  "epic: EP-028", "summary: Width of the reading column", `status: ${status}`, "wave: W-06a", "stream: S-docs",
  "tasks:",
  "  - id: EP-028-T00", "    title: Measure", "    status: done",
  "  - id: EP-028-T01", "    title: Пользователь принимает раскладку", "    status: done",
  gate,
].join("\n") + "\n";
const openEpic = { path: "epics/EP-028.yaml", content: epicContent("in_progress") };
const closedEpic = { path: "epics/archive/EP-028.yaml", content: epicContent("done", "release_gate:\n  verdict: ready") };

const before = buildPlan([release, wave("W-06a"), openEpic]);
const after = buildPlan([release, wave("W-06a", "plan/waves/archive/W-06a.yaml"), closedEpic]);
const removed = buildPlan([release, wave("W-06b")]);

test("an epic closed into the archive is found by id at its new path and line", () => {
  assert.deepEqual(locatePlanObject(before, { kind: "epic", id: "EP-028" }),
    { kind: "epic", id: "EP-028", path: "epics/EP-028.yaml", line: 1, title: "EP-028 · Width of the reading column", archived: false });
  assert.deepEqual(locatePlanObject(after, { kind: "epic", id: "EP-028" }),
    { kind: "epic", id: "EP-028", path: "epics/archive/EP-028.yaml", line: 1, title: "EP-028 · Width of the reading column", archived: true });
});

test("a task of an archived epic is found at the archive path and its own line", () => {
  const location = locatePlanObject(after, { kind: "task", id: "EP-028-T01" });
  assert.equal(location.path, "epics/archive/EP-028.yaml");
  assert.equal(location.line, 10);
  assert.equal(location.title, "EP-028-T01 · Пользователь принимает раскладку");
  assert.equal(location.archived, true);
  assert.equal(closedEpic.content.split("\n")[location.line - 1].trim(), "- id: EP-028-T01");
  // Without a kind the id is enough (ids are unique across the plan).
  assert.equal(locatePlanObject(after, { id: "EP-028-T01" }).kind, "task");
});

test("a moved wave is found by id at its new path", () => {
  assert.deepEqual(locatePlanObject(after, { kind: "wave", id: "W-06a" }),
    { kind: "wave", id: "W-06a", path: "plan/waves/archive/W-06a.yaml", line: 1, title: "W-06a · Wave W-06a", archived: true });
  // The kind narrows the search: a wave id is not a task.
  assert.equal(locatePlanObject(after, { kind: "task", id: "W-06a" }), null);
});

test("a removed object is reported as gone, with a clear text and no raw host error", () => {
  assert.equal(locatePlanObject(removed, { kind: "task", id: "EP-028-T01" }), null);
  assert.equal(locatePlanObject(removed, { kind: "epic", id: "EP-028" }), null);
  assert.equal(locatePlanObject(removed, { kind: "wave", id: "W-06a" }), null);
  assert.equal(goneText({ kind: "task", id: "EP-028-T01" }), "Задачи EP-028-T01 больше нет в плане");
  assert.equal(goneText({ kind: "epic", id: "EP-028" }), "Эпика EP-028 больше нет в плане");
  assert.equal(goneText({ kind: "wave", id: "W-06a" }), "Волны W-06a больше нет в плане");
  // The kind of an older target is read from the id.
  assert.equal(goneText({ id: "EP-028-T01" }), "Задачи EP-028-T01 больше нет в плане");
  assert.equal(goneText({ id: "W-06a-docs-width" }), "Волны W-06a-docs-width больше нет в плане");
  assert.doesNotMatch(goneText({ id: "EP-028" }), /HTTP|404|\/Users\//);
});

test("a missing file is not retried; a transient failure is", () => {
  assert.equal(classifyReadFailure("HTTP 404: Path does not exist: /home/example/projects/roadmap/epics/EP-028.yaml"), "missing");
  assert.equal(classifyReadFailure("ENOENT: no such file or directory, open '/srv/plan/epics/EP-028.yaml'"), "missing");
  assert.equal(classifyReadFailure("Failed to fetch"), "transient");
  assert.equal(classifyReadFailure("HTTP 502: Host auxiliary is offline"), "transient");
  assert.equal(classifyReadFailure("проверка: сбой ответа"), "transient");
  assert.equal(classifyReadFailure("Файл ../x.yaml не входит в план"), "invalid");
});

test("targets carry their id; older targets without it are read back", () => {
  const ref = { kind: "task", id: "EP-028-T01" };
  assert.deepEqual(refFromTarget({ path: "epics/EP-028.yaml", line: 10, title: "anything", ref }), ref);
  // An older target: the title the board gave it.
  assert.deepEqual(refFromTarget({ path: "epics/EP-028.yaml", line: 10, title: "EP-028-T01 · Пользователь принимает раскладку" }), { id: "EP-028-T01" });
  assert.deepEqual(refFromTarget({ path: "plan/waves/W-06a.yaml", line: 1, title: "W-06a · Wave" }), { kind: "wave", id: "W-06a" });
  // No id in the title: the line of the last successful read, then the file name.
  assert.deepEqual(refFromTarget({ path: "epics/EP-028.yaml", line: 10, title: "Раскладка" }, openEpic.content), { kind: "task", id: "EP-028-T01" });
  assert.deepEqual(refFromTarget({ path: "epics/EP-028.yaml", line: 1, title: "Раскладка" }, openEpic.content), { kind: "epic", id: "EP-028" });
  assert.deepEqual(refFromTarget({ path: "epics/EP-028.yaml", line: 10, title: "Раскладка" }), { kind: "epic", id: "EP-028" });
  assert.deepEqual(refFromTarget({ path: "plan/waves/W-06a.yaml", line: 3, title: "" }), { kind: "wave", id: "W-06a" });
  // Nothing to go by: the tab says so instead of guessing.
  assert.equal(refFromTarget({ path: "epics/_template.yaml", line: 1, title: "Шаблон" }), null);
  assert.equal(refFromTarget({ path: "plan/releases/R0.yaml", line: 1, title: "Релиз" }), null);
  // A malformed ref in a target is ignored, not trusted.
  assert.deepEqual(refFromTarget({ path: "epics/EP-028.yaml", line: 1, title: "EP-028 · x", ref: { kind: "nope", id: "EP-028" } }), { id: "EP-028" });
  // An older target found through its read-back id lands where the plan has it now.
  assert.equal(locatePlanObject(after, refFromTarget({ path: "epics/EP-028.yaml", line: 10, title: "EP-028-T01 · …" })).path, "epics/archive/EP-028.yaml");
});

test("the line of an object in a re-read file follows edits; a missing one is null", () => {
  assert.equal(lineInContent(closedEpic.content, { kind: "task", id: "EP-028-T01" }), 10);
  assert.equal(lineInContent("# moved\n" + closedEpic.content, { id: "EP-028-T01" }), 11);
  assert.equal(lineInContent(closedEpic.content, { kind: "epic", id: "EP-028" }), 1);
  assert.equal(lineInContent(wave("W-06a").content, { kind: "wave", id: "W-06a" }), 1);
  assert.equal(lineInContent(closedEpic.content, { kind: "task", id: "EP-028-T09" }), null);
  // An id is matched whole: EP-028-T0 is not EP-028-T01.
  assert.equal(lineInContent(closedEpic.content, { kind: "task", id: "EP-028-T0" }), null);
});
