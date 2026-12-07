import test from "node:test";
import assert from "node:assert/strict";
import { parsePlanScope, planCandidates, planScopeId, primarySource, readStoredSource, rootCandidates, sortSources, sourceKey } from "../plan-sources.ts";

const primary = { hostId: "host_primary", path: "/home/example/projects/roadmap", isDefault: true };
const remote = { hostId: "host_remote", path: "/srv/projects/roadmap", isDefault: false };

test("without a chosen copy the primary copy is read as before W-08a (old override, then .workbench.local and root)", () => {
  assert.equal(primarySource([remote, primary]), primary);
  assert.equal(primarySource([remote]), remote);
  assert.equal(primarySource([]), null);
  assert.deepEqual(planCandidates([primary, remote], null, null), {
    selected: false,
    candidates: [{ hostId: "host_primary", rootPath: "/home/example/projects/roadmap/.workbench.local" }, { hostId: "host_primary", rootPath: "/home/example/projects/roadmap" }],
  });
  // The old stored path (no machine) stays a path on the primary copy: compatibility of { rootPath }.
  assert.deepEqual(planCandidates([primary, remote], { rootPath: "/plans/custom" }, null), { selected: false, candidates: [{ hostId: "host_primary", rootPath: "/plans/custom" }] });
});

test("a chosen copy wins while its machine is still a copy of the project; a stale choice is ignored", () => {
  const chosen = { hostId: "host_remote", rootPath: "/srv/projects/roadmap" };
  const { selected, candidates } = planCandidates([primary, remote], { rootPath: "/plans/custom" }, chosen);
  assert.equal(selected, true);
  assert.deepEqual(candidates[0], chosen);
  // An empty saved directory does not hide the plan: the usual places of the same copy follow, never the primary copy.
  assert.deepEqual(candidates.slice(1), [{ hostId: "host_remote", rootPath: "/srv/projects/roadmap/.workbench.local" }]);
  assert.ok(candidates.every((item) => item.hostId === "host_remote"));
  assert.equal(planCandidates([primary], null, chosen).selected, false);
  assert.equal(planCandidates([primary], null, chosen).candidates[0].hostId, "host_primary");
});

test("non-primary copies are searched in .workbench.local and the copy root; the old override applies only to the primary", () => {
  assert.deepEqual(rootCandidates(remote, { rootPath: "/plans/custom" }, false).map((item) => item.rootPath),
    ["/srv/projects/roadmap/.workbench.local", "/srv/projects/roadmap"]);
  assert.deepEqual(rootCandidates(primary, { rootPath: "/plans/custom" }, true), [{ hostId: "host_primary", rootPath: "/plans/custom" }]);
});

test("stored choice is validated; the key is separate from the old root key", () => {
  assert.equal(sourceKey("proj_1"), "source:proj_1");
  assert.deepEqual(readStoredSource({ hostId: "h", rootPath: "/a" }), { hostId: "h", rootPath: "/a" });
  for (const bad of [null, "x", {}, { hostId: "", rootPath: "/a" }, { hostId: "h", rootPath: "relative" }, { rootPath: "/a" }]) assert.equal(readStoredSource(bad), null);
});

test("the picker lists the primary copy first, then by machine and path", () => {
  const sorted = sortSources([
    { isDefault: false, hostName: "remote", path: "/b" }, { isDefault: false, hostName: "auxiliary", path: "/a" }, { isDefault: true, hostName: "primary", path: "/r" },
  ]);
  assert.deepEqual(sorted.map((item) => item.hostName), ["primary", "auxiliary", "remote"]);
});

test("plan sessions are keyed by the copy: machine and plan directory round-trip, wave ids are not plan scopes", () => {
  const id = planScopeId("host_remote", "/srv/projects/sample");
  assert.equal(id, "_plan:host_remote:/srv/projects/sample");
  assert.deepEqual(parsePlanScope(id), { hostId: "host_remote", rootPath: "/srv/projects/sample" });
  assert.notEqual(planScopeId("host_primary", "/a"), planScopeId("host_remote", "/a"));
  for (const wave of ["W-01-example", "_plugin", "_plan:", "_plan:host_primary", "_plan::/abs", "_plan:host_primary:relative"]) assert.equal(parsePlanScope(wave), null, wave);
});
