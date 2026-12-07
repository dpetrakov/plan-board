import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildPlan } from "../model.ts";

test("the public example counts the archive and exposes the human blocker", () => {
  const paths = [
    "plan/releases/R0.yaml",
    "plan/waves/W-01.yaml",
    "plan/waves/W-02.yaml",
    "epics/archive/EP-001.yaml",
    "epics/EP-002.yaml",
  ];
  const plan = buildPlan(paths.map((path) => ({
    path, content: readFileSync(new URL("../examples/getting-started/" + path, import.meta.url), "utf8"),
  })));
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.releases[0].doneEpics, 1);
  assert.equal(plan.waves[0].archived, 1);
  assert.equal(plan.waves[1].humanBlocked, 1);
  const task = plan.waves[1].epics[0].tasks.find((task) => task.id === "EP-002-T2");
  assert.equal(task.status, "blocked");
  assert.ok(task.line > 0);
});
