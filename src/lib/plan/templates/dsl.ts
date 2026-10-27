import { newId, renumber } from "../ops";
import { ensureStandardItems } from "../standard";
import type { Plan, PlanActivity, ProcessGroup } from "../types";

/**
 * Compact authoring format for built-in templates.
 *   t(name, group, [O, M, P], ownerRole, deliverable, deps?)
 * `deps` lists predecessor names within the same template (finish-to-start).
 * "^" means "the previous task in this workstream". `{ ms: true }` marks a milestone.
 */
export type TaskDef = {
  name: string;
  group: ProcessGroup;
  d: [number, number, number];
  owner: string;
  deliverable: string;
  deps: string[];
  ms?: boolean;
  desc?: string;
};

export const G = {
  I: "INITIATING",
  P: "PLANNING",
  E: "EXECUTING",
  M: "MONITORING_CONTROLLING",
  C: "CLOSING",
} as const satisfies Record<string, ProcessGroup>;

export function t(
  name: string,
  group: ProcessGroup,
  d: [number, number, number],
  owner: string,
  deliverable: string,
  deps: string[] = ["^"],
  extra: { ms?: boolean; desc?: string } = {}
): TaskDef {
  return { name, group, d, owner, deliverable, deps, ...extra };
}

export const milestone = (
  name: string,
  group: ProcessGroup,
  owner: string,
  deps: string[]
): TaskDef => t(name, group, [0, 0, 0], owner, name, deps, { ms: true });

export interface TemplateDef {
  workstreams: { name: string; description?: string; tasks: TaskDef[] }[];
}

/** Builds a Plan from a template definition and enforces the PMBOK standard items. */
export function buildTemplatePlan(def: TemplateDef): Plan {
  const wsList = def.workstreams.map((w) => ({
    id: newId("new-ws"),
    name: w.name,
    description: w.description ?? "",
  }));
  const byName = new Map<string, PlanActivity>();
  const activities: PlanActivity[] = [];
  def.workstreams.forEach((w, wi) => {
    let prev: PlanActivity | null = null;
    for (const task of w.tasks) {
      const a: PlanActivity = {
        id: newId(),
        workstreamId: wsList[wi].id,
        parentId: null,
        wbsCode: "",
        name: task.name,
        description: task.desc ?? "",
        deliverable: task.deliverable,
        processGroup: task.group,
        durationO: task.d[0],
        durationM: task.d[1],
        durationP: task.d[2],
        effortHours: null,
        ownerRole: task.owner,
        isMilestone: !!task.ms,
        isGate: false,
        standardKey: null,
        dependencies: [],
      };
      if (byName.has(task.name)) throw new Error(`Template task name repeated: ${task.name}`);
      byName.set(task.name, a);
      activities.push(a);
      (a as PlanActivity & { _deps?: string[]; _prev?: PlanActivity | null })._deps = task.deps;
      (a as PlanActivity & { _prev?: PlanActivity | null })._prev = prev;
      prev = a;
    }
  });
  for (const a of activities) {
    const meta = a as PlanActivity & { _deps?: string[]; _prev?: PlanActivity | null };
    for (const dn of meta._deps ?? []) {
      const pred = dn === "^" ? meta._prev : byName.get(dn);
      if (dn !== "^" && !pred)
        throw new Error(`Template dependency not found: "${dn}" (for "${a.name}")`);
      if (pred && !a.dependencies.some((x) => x.predecessorId === pred.id)) {
        a.dependencies.push({ predecessorId: pred.id, type: "FS", lagDays: 0 });
      }
    }
    delete meta._deps;
    delete meta._prev;
  }
  return ensureStandardItems(renumber({ workstreams: wsList, activities }));
}
