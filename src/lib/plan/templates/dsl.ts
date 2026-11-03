import { newId, renumber } from "../ops";
import { GATE_KEYS, ensureStandardItems } from "../standard";
import type { Plan, PlanActivity, ProcessGroup } from "../types";

/**
 * Compact authoring format for built-in templates.
 *   t(name, group, [O, M, P], ownerRole, deliverable, deps?)
 * `deps` lists predecessor names within the same template (finish-to-start; "Name|FF" gives another link type).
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
  /** "Execute Day N": this task is the Nth day of the event (stored by number, never by date). */
  eventDay?: number;
  /** "As late as possible": the work finishes on the working day before Event Day 1 (set-up, rehearsal, readiness review). */
  justInTime?: boolean;
  /** Held to the last day of the event (tear-down): pinned like an "Execute Day N" activity. */
  lastEventDay?: boolean;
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
  extra: {
    ms?: boolean;
    desc?: string;
    eventDay?: number;
    justInTime?: boolean;
    lastEventDay?: boolean;
  } = {}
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

/**
 * Where a template's work sits against Go-Live Approval. Go-Live Approval is the approval to DELIVER: the work that is the
 * delivery itself (the event, the launch, the cutover, the move, the roll-out) and everything after it (post-event survey,
 * hypercare, handover) comes AFTER it; the preparation and the readiness reviews come BEFORE it.
 *  - `afterGoLive`: delivery tasks of the template, by name. They wait for Go-Live Approval.
 *  - `beforeGoLive`: readiness reviews written as monitoring tasks, by name: Go-Live Approval waits for them.
 * Every closing task (the CLOSING group) also waits for Go-Live Approval, and so does what follows a delivery task.
 */
export interface GoLiveRules {
  afterGoLive: string[];
  beforeGoLive?: string[];
}

/** Builds a Plan from a template definition and enforces the PMBOK standard items. */
export function buildTemplatePlan(
  def: TemplateDef,
  rules: GoLiveRules = { afterGoLive: [] }
): Plan {
  const after = new Set(rules.afterGoLive);
  const before = new Set(rules.beforeGoLive ?? []);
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
        // Delivery tasks are held out of the "everything executing comes before Go-Live" wiring until Go-Live is in the plan.
        processGroup: after.has(task.name)
          ? "MONITORING_CONTROLLING"
          : before.has(task.name)
            ? "EXECUTING"
            : task.group,
        durationO: task.d[0],
        durationM: task.d[1],
        durationP: task.d[2],
        effortHours: null,
        ownerRole: task.owner,
        isMilestone: !!task.ms,
        isGate: false,
        standardKey: null,
        dependencies: [],
        ...(task.eventDay ? { eventDay: task.eventDay } : {}),
        ...(task.justInTime ? { finishBeforeEvent: true } : {}),
        ...(task.lastEventDay ? { heldToLastEventDay: true } : {}),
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
    for (const raw of meta._deps ?? []) {
      // "Name|FF": a link type other than finish-to-start ("|SS", "|FF", "|SF").
      const [dn, kind] = raw.split("|");
      const type = (kind ?? "FS") as PlanActivity["dependencies"][number]["type"];
      const pred = dn === "^" ? meta._prev : byName.get(dn);
      if (dn !== "^" && !pred)
        throw new Error(`Template dependency not found: "${dn}" (for "${a.name}")`);
      if (pred && !a.dependencies.some((x) => x.predecessorId === pred.id)) {
        a.dependencies.push({ predecessorId: pred.id, type, lagDays: 0 });
      }
    }
    delete meta._deps;
    delete meta._prev;
  }
  const first = ensureStandardItems(renumber({ workstreams: wsList, activities }));
  const goLive = first.activities.find((a) => a.standardKey === GATE_KEYS.golive)!;
  const original = new Map<string, PlanActivity["processGroup"]>();
  for (const w of def.workstreams) for (const task of w.tasks) original.set(task.name, task.group);
  // Now the delivery tasks and the closing tasks wait for Go-Live Approval, and the closing items wait for them.
  const wired = first.activities.map((a) => {
    const isDelivery = after.has(a.name);
    const isClosing = !a.standardKey && original.get(a.name) === "CLOSING";
    if (!isDelivery && !isClosing) return a;
    return {
      ...a,
      processGroup: original.get(a.name) ?? a.processGroup,
      dependencies: a.dependencies.some((d) => d.predecessorId === goLive.id)
        ? a.dependencies
        : [...a.dependencies, { predecessorId: goLive.id, type: "FS" as const, lagDays: 0 }],
    };
  });
  return ensureStandardItems(renumber({ ...first, activities: wired }));
}
