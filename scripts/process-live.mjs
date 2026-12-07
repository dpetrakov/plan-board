#!/usr/bin/env node

//   node --experimental-strip-types plugins/plan-board/scripts/process-live.mjs portfolio|flow|week [project-id] [--json]
import { execFile } from "node:child_process";
import { register } from "node:module";
import { promisify } from "node:util";

register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (error) { if (specifier.startsWith(".") && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context); throw error; }
}`));
const { default: plugin } = await import("../server.ts");
const run = promisify(execFile);
async function bbJson(args) {
  const { stdout } = await run("bb", [...args, "--json"], { maxBuffer: 64 * 1024 * 1024 }).catch((error) => ({ stdout: error.stdout ?? "" }));
  const value = JSON.parse(stdout || "null");
  if (value && value.ok === false) throw new Error(value.error?.message ?? "bb: ошибка");
  return value;
}

let active = 0;
const waiting = [];
async function limited(work) {
  if (active >= 24) await new Promise((resolve) => waiting.push(resolve));
  active += 1;
  try { return await work(); } finally { active -= 1; waiting.shift()?.(); }
}
let calls = 0;
const call = (args) => limited(() => { calls += 1; return bbJson(args); });
const hosts = (await call(["host", "list"])) ?? [];
const kv = new Map();
let cli;
await plugin({
  sdk: {
    projects: { list: () => call(["project", "list"]) },
    hosts: { list: async () => hosts.map((host) => ({ id: host.id, name: host.name, status: host.status })) },
    files: {
      listPaths: async ({ hostId, path, limit }) => call(["file", "paths", path, "--host", hostId, "--files", "--limit", String(limit ?? 2000)]),
      read: async ({ hostId, path, rootPath }) => {
        const file = await call(["file", "read", path, "--host", hostId, ...(rootPath ? ["--root", rootPath] : [])]);
        return { content: file.content, contentEncoding: file.contentEncoding ?? "utf8" };
      },
    },
    threads: { list: async ({ projectId, limit }) => ((await call(["thread", "list", "--project", projectId])) ?? []).slice(0, limit ?? 25) },
  },
  storage: { kv: { get: async (key) => kv.get(key) ?? null, set: async (key, value) => void kv.set(key, value), delete: async (key) => void kv.delete(key) } },
  rpc: { register: () => undefined },
  cli: { register: (definition) => { cli = definition; } },
});
const started = Date.now();
const result = await cli.run(process.argv.slice(2), { projectId: process.env.BB_PROJECT_ID });
if (result.stdout) console.log(result.stdout);
if (result.stderr) console.error(result.stderr);
console.error(`[process-live] exit ${result.exitCode}, вызовов bb ${calls}, ${((Date.now() - started) / 1000).toFixed(1)} с`);
process.exitCode = result.exitCode;
