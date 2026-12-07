import assert from "node:assert/strict";
import test from "node:test";
import { displayProjectionStatus, language, tr } from "../i18n.ts";
import { sessionStatus } from "../session-status.ts";
import { W, counted, waveMark } from "../ui/status.ts";
import { ageText } from "../lib/process-text.ts";

test("English is the default, with stable projection keys and English UI labels", () => {
  assert.equal(language, "en");
  assert.equal(displayProjectionStatus("заблокирована"), "blocked");
  assert.equal(waveMark({ status: "заблокирована", humanBlocked: 1 }).word, "Waiting for a person");
  assert.equal(sessionStatus({ archived: true }).label, "archived");
  assert.equal(counted(21, W.task), "21 tasks");
  assert.equal(ageText(0), "less than an hour");
  assert.equal(tr("Open {1}: {0}", "ignored", "details {1}", "file"), "Open file: details {1}");
  assert.equal(displayProjectionStatus("constructor"), "constructor");
});
