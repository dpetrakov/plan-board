import assert from "node:assert/strict";
import test from "node:test";
import { blockEnd } from "../lib/yaml-block.ts";

const epic = [
  "epic: EP-006",            // 1
  "summary: Markdown",       // 2
  "tasks:",                  // 3
  "  - id: EP-006-T01",      // 4
  "    title: First",        // 5
  "    status: done",        // 6
  "",                        // 7
  "  - id: EP-006-T02",      // 8
  "    title: Second",       // 9
  "    acceptance:",         // 10
  "      - one",             // 11
  "release_gate:",           // 12
  "  verdict: ready",        // 13
].join("\n");

test("a task block runs to the line before the next task, without the blank tail", () => {
  assert.equal(blockEnd(epic, 4), 6);
});

test("the last task block ends before the next top-level key", () => {
  assert.equal(blockEnd(epic, 8), 11);
});

test("a scalar top-level key is a one-line block", () => {
  assert.equal(blockEnd(epic, 1), 1);
  assert.equal(blockEnd(epic, 2), 2);
});

test("a line outside the file maps to itself", () => {
  assert.equal(blockEnd(epic, 40), 40);
  assert.equal(blockEnd(epic, 0), 1);
});
