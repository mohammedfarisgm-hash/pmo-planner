import { PROJECT_TYPES } from "@/lib/plan/project-types";

export const PROJECT_STATUSES = ["DRAFT", "PLANNING", "BASELINED", "EXECUTING", "CLOSED"] as const;

export interface ProjectFilter {
  q: string;
  status: (typeof PROJECT_STATUSES)[number] | "";
  type: (typeof PROJECT_TYPES)[number] | "";
}

/** Reads list filters from untrusted query-string values; anything unrecognised is ignored. */
export function parseProjectFilter(
  params: Record<string, string | string[] | undefined>
): ProjectFilter {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const status = one(params.status);
  const type = one(params.type);
  return {
    q: one(params.q).trim().slice(0, 100),
    status: (PROJECT_STATUSES as readonly string[]).includes(status)
      ? (status as ProjectFilter["status"])
      : "",
    type: (PROJECT_TYPES as readonly string[]).includes(type)
      ? (type as ProjectFilter["type"])
      : "",
  };
}

export function filterProjects<T extends { name: string; status: string; type: string }>(
  projects: T[],
  f: ProjectFilter
): T[] {
  const q = f.q.toLowerCase();
  return projects.filter(
    (p) =>
      (!q || p.name.toLowerCase().includes(q)) &&
      (!f.status || p.status === f.status) &&
      (!f.type || p.type === f.type)
  );
}
