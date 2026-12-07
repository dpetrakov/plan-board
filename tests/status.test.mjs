import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  counted, cutoffMark, demoMark, EPIC_ORDER, EPIC_STATUS, epicMark, epicNote, epicWaitsForHuman, SESSION_ORDER, SESSION_STATES,
  taskMark, W, WAVE_LEGEND, waveMark,
} from "../ui/status.ts";

const icons = fs.readFileSync(new URL("../ui/icons.tsx", import.meta.url), "utf8");
const known = new Set([...icons.matchAll(/"([a-z0-9-]+)": [A-Z]|\b([a-z]+): [A-Z][A-Za-z0-9]+[,\s]/g)].map((m) => m[1] ?? m[2]));

test("every status has a word, a Lucide icon known to ui/icons.tsx and a tone", () => {
  const marks = [
    ...Object.values(EPIC_STATUS), ...WAVE_LEGEND,
    ...["done", "in_progress", "blocked", "pending", "cancelled"].map((status) => taskMark({ status, blockedReason: "" })),
    taskMark({ status: "blocked", blockedReason: "needs-human: ответ" }),
    ...["passed", "waived", "findings_open", "pending", undefined].map(cutoffMark), demoMark("passed"), demoMark(undefined),
  ];
  for (const mark of marks) {
    assert.ok(mark.word.length > 1, JSON.stringify(mark));
    assert.ok(known.has(mark.icon), `icon ${mark.icon} is not in ui/icons.tsx`);
    assert.match(mark.tone, /^(done|active|warn|blocked|waiting|review|idle)$/);
  }
});

test("epic statuses differ by icon (shape), not only by tone; board letters are kept", () => {
  const icons = EPIC_ORDER.map((key) => EPIC_STATUS[key].icon);
  assert.equal(new Set(icons).size, icons.length);
  assert.deepEqual(EPIC_ORDER.map((key) => EPIC_STATUS[key].letter), ["D", "I", "W", "B", "P", "U"]);
  const waves = WAVE_LEGEND.map((mark) => mark.icon);
  assert.equal(new Set(waves).size, waves.length, "wave statuses differ by icon");
});

test("human-blocked epics and tasks are told apart from other blocks", () => {
  const human = { status: "in_progress", displayStatus: "blocked", blockedReason: "", tasks: [{ id: "T1", title: "", status: "blocked", blockedReason: "needs-human: принять", line: 1 }] };
  const other = { ...human, tasks: [{ id: "T1", title: "", status: "blocked", blockedReason: "ждёт сборку", line: 1 }] };
  assert.equal(epicWaitsForHuman(human), true);
  assert.equal(epicMark(human).icon, "hand");
  assert.equal(epicMark(human).letter, "B");
  assert.equal(epicMark(other).icon, "circle-slash");
  assert.equal(epicNote(other), "Все оставшиеся задачи заблокированы. В YAML статус эпика: in_progress.");
  assert.equal(epicMark({ status: "blocked", displayStatus: "blocked", blockedReason: "needs-human: ок", tasks: [] }).word, "Ждёт человека");
  assert.equal(epicMark({ status: "weird", displayStatus: "weird", blockedReason: "", tasks: [] }).letter, "U");
  assert.equal(waveMark({ status: "заблокирована", humanBlocked: 1 }).word, "Ждёт человека");
  assert.equal(waveMark({ status: "заблокирована", humanBlocked: 0 }).word, "Заблокирована");
});

test("every wave status of the projection has its own mark", () => {
  const statuses = ["в работе", "требует внимания", "ждёт отсечки", "заблокирована", "закрыта", "разложена, не начата", "не разложена"];
  for (const status of statuses) assert.notEqual(waveMark({ status, humanBlocked: 0 }).icon, "circle-help", status);
});

test("sessions: each state has a word; actionable ones are counted in words", () => {
  for (const state of SESSION_ORDER) assert.ok(SESSION_STATES[state].word);
  assert.equal(counted(1, SESSION_STATES["needs-input"].say), "1 ждёт ответа");
  assert.equal(counted(3, SESSION_STATES["needs-input"].say), "3 ждут ответа");
  assert.equal(counted(5, W.epic), "5 эпиков");
  assert.equal(counted(2, W.task), "2 задачи");
  assert.equal(counted(21, W.epic), "21 эпик");
});
