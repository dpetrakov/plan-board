/** Root-relative path of a plan YAML file, or null when it leaves the plan directories. */
export function planFilePath(candidate: string): string | null {
  const normalized = candidate.replaceAll("\\", "/");
  const parts = normalized.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  if (!normalized.endsWith(".yaml")) return null;
  const allowed = ["plan/releases/", "plan/waves/", "epics/"];
  return allowed.some((prefix) => normalized.startsWith(prefix)) ? normalized : null;
}
