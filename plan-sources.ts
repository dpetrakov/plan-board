

export type SourceLike = { hostId: string; path: string; isDefault?: boolean };
export type StoredRoot = { rootPath: string };
export type StoredSource = { hostId: string; rootPath: string };
export type RootCandidate = { hostId: string; rootPath: string };

export const sourceKey = (projectId: string) => `source:${projectId}`;

export function primarySource<T extends SourceLike>(sources: readonly T[]): T | null {
  return sources.find((item) => item.isDefault) ?? sources[0] ?? null;
}

export function rootCandidates(source: SourceLike, override: StoredRoot | null, primary: boolean): RootCandidate[] {
  if (primary && override) return [{ hostId: source.hostId, rootPath: override.rootPath }];

  return [`${source.path.replace(/\/+$/, "")}/.workbench.local`, source.path].map((rootPath) => ({ hostId: source.hostId, rootPath }));
}

export function planCandidates(sources: readonly SourceLike[], override: StoredRoot | null, chosen: StoredSource | null): { candidates: RootCandidate[]; selected: boolean } {
  const own = chosen ? sources.filter((item) => item.hostId === chosen.hostId) : [];
  if (chosen && own.length) {
    // The saved directory first; if it has no plan (moved, or an empty .workbench.local), the usual places of that copy.
    const rest = own.flatMap((item) => rootCandidates(item, null, false)).filter((item) => item.rootPath !== chosen.rootPath);
    return { candidates: [chosen, ...rest], selected: true };
  }
  const primary = primarySource(sources);
  return { candidates: primary ? rootCandidates(primary, override, true) : [], selected: false };
}

export function readStoredSource(value: unknown): StoredSource | null {
  if (!value || typeof value !== "object") return null;
  const { hostId, rootPath } = value as Record<string, unknown>;
  return typeof hostId === "string" && hostId && typeof rootPath === "string" && rootPath.startsWith("/") ? { hostId, rootPath } : null;
}

export type SourceView = {
  hostId: string; hostName: string; path: string; isDefault: boolean; connected: boolean;
  planRoot: string | null; problem: "offline" | "no-plan" | "error" | null; detail: string | null; active: boolean;
};

export function sortSources<T extends { isDefault: boolean; hostName: string; path: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.hostName.localeCompare(b.hostName) || a.path.localeCompare(b.path));
}

const PLAN_SCOPE = "_plan:";
export const planScopeId = (hostId: string, rootPath: string) => `${PLAN_SCOPE}${hostId}:${rootPath}`;
export function parsePlanScope(id: string): StoredSource | null {
  if (!id.startsWith(PLAN_SCOPE)) return null;
  const rest = id.slice(PLAN_SCOPE.length);
  const colon = rest.indexOf(":");
  return colon > 0 ? readStoredSource({ hostId: rest.slice(0, colon), rootPath: rest.slice(colon + 1) }) : null;
}
