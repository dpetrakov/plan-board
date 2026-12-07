import assert from "node:assert/strict";
import test from "node:test";
import { sessionStatus } from "../session-status.ts";

const session = (overrides = {}) => ({
  status: "idle", runtimeStatus: "idle", hasPendingInteraction: false,
  queuedWork: "none", archived: false, ...overrides,
});

test("pending human response takes precedence over an active turn", () => {
  assert.deepEqual(sessionStatus(session({ status: "active", runtimeStatus: "active", hasPendingInteraction: true })),
    { state: "needs-input", label: "ожидает ответа" });
});

test("archive and failure remain distinct from paused sessions", () => {
  assert.equal(sessionStatus(session({ archived: true, status: "error" })).state, "archived");
  assert.equal(sessionStatus(session({ status: "error" })).state, "error");
  assert.equal(sessionStatus(session()).state, "paused");
});

test("host waits and queued work have separate meanings", () => {
  assert.equal(sessionStatus(session({ runtimeStatus: "waiting-for-host" })).state, "host");
  assert.deepEqual(sessionStatus(session({ queuedWork: "waiting" })), { state: "transition", label: "в очереди" });
});
