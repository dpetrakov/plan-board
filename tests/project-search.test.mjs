import test from "node:test";
import assert from "node:assert/strict";
import { projectOptions, projectMatches } from "../project-search.ts";

test("project search includes every source and machine without merging identities or changing primary root", () => {
  const sources = [{ hostId: "a", path: "/first", isDefault: true }, { hostId: "b", path: "/second", isDefault: false }];
  const projects = [{ id: "one", name: "Same", kind: "standard", sources }, { id: "two", name: "Same", kind: "standard", sources: [] }, { id: "personal", name: "Personal", kind: "personal" }];
  const options = projectOptions(projects, [{ id: "a", name: "primary" }, { id: "b", name: "remote" }]);
  assert.deepEqual(options.map((item) => item.id), ["one", "two"]);
  assert.equal(options[0].path, "/first");
  assert(projectMatches(options[0], ["/second", "REMOTE"]));
  assert(projectMatches(options[0], ["primary"]));
  assert(!projectMatches(options[1], ["remote"]));
  assert(projectMatches({ id: "old", name: "Legacy", path: "/root", remote: null }, ["legacy", "/root"]));
});
