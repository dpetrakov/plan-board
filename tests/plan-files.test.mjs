import assert from "node:assert/strict";
import test from "node:test";
import { planFilePath } from "../lib/plan-files.ts";

test("plan YAML files inside the plan directories are readable", () => {
  assert.equal(planFilePath("epics/EP-006.yaml"), "epics/EP-006.yaml");
  assert.equal(planFilePath("epics/archive/EP-001.yaml"), "epics/archive/EP-001.yaml");
  assert.equal(planFilePath("plan/waves/W-02.yaml"), "plan/waves/W-02.yaml");
  assert.equal(planFilePath("plan\\releases\\R2.yaml"), "plan/releases/R2.yaml");
});

test("paths that leave the plan or are not YAML are rejected", () => {
  assert.equal(planFilePath("epics/../README.md"), null);
  assert.equal(planFilePath("../epics/EP-006.yaml"), null);
  assert.equal(planFilePath("/home/example/epics/EP-006.yaml"), null);
  assert.equal(planFilePath("epics//EP-006.yaml"), null);
  assert.equal(planFilePath("docs/plan.yaml"), null);
  assert.equal(planFilePath("epics/notes.md"), null);
});
