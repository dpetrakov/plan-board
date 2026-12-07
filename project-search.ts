/** Full source metadata is only for search. The plan root and primary source keep their existing semantics. */
export type SearchProject = { id: string; name: string; kind: string; gitRemoteUrl?: string | null; sources?: { hostId?: string; path?: string; isDefault?: boolean }[] };
export type ProjectOption = { id: string; name: string; path: string | null; remote: string | null; search?: string[] };
export function projectOptions(projects: readonly SearchProject[], hosts: readonly { id: string; name: string }[]): ProjectOption[] {
  const names = new Map(hosts.map((host) => [host.id, host.name]));
  return projects.filter((project) => project.kind === "standard").map((project) => {
    const source = project.sources?.find((item) => item.isDefault) ?? project.sources?.[0];
    return { id: project.id, name: project.name, path: source?.path ?? null, remote: project.gitRemoteUrl ?? null,
      search: project.sources?.flatMap((item) => [item.path ?? "", names.get(item.hostId ?? "") ?? ""]) ?? [] };
  });
}
export function projectMatches(project: ProjectOption, terms: readonly string[]) {
  const text = [project.name, project.path, project.remote, ...project.search ?? []].join(" ").toLocaleLowerCase();
  return terms.every((term) => text.includes(term.toLocaleLowerCase()));
}
