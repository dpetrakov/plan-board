import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const tests = readdirSync(new URL("../tests/", import.meta.url)).filter((file) => file.endsWith(".test.mjs"));
const english = ["english-smoke.test.mjs", "example.test.mjs"];
for (const [locale, suite] of [
  ["ru", tests.filter((name) => name !== "english-smoke.test.mjs")],
  ["en", english],
]) {
  const result = spawnSync(process.execPath, ["--experimental-strip-types", "--test", ...suite.map((name) => "tests/" + name)], {
    env: { ...process.env, PLAN_BOARD_LANG: locale }, stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
