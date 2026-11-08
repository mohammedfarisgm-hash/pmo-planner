import { assertAcyclic, wouldCreateCycle } from "./graph";
import type {
  DependencyType,
  Plan,
  PlanActivity,
  PlanDependency,
  PlanWorkstream,
  ProcessGroup,
} from "./types";

/** An editor operation was refused. The message is safe to show the user. */
export class PlanOpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanOpError";
  }
}

let counter = 0;
/** Client-side id for rows that don't exist in the database yet. */
export function newId(prefix = "new"): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export const isNewId = (id: string) => id.startsWith("new-");

// ---------- PERT ----------

/** PERT expected duration = (O + 4M + P) / 6, in working days. */
export function pertExpected(o: number, m: number, p: number): number {
  return (o + 4 * m + p) / 6;
}

/** Keep O <= M <= P without disturbing the value the user just edited. */
export function normalizeDurations(
  d: { durationO: number; durationM: number; durationP: number },
  edited: "durationO" | "durationM" | "durationP"
) {
  let { durationO: o, durationM: m, durationP: p } = d;
  if (edited === "durationM") {
    o = Math.min(o, m);
    p = Math.max(p, m);
  } else if (edited === "durationO") {
    m = Math.max(m, o);
    p = Math.max(p, m);
  } else {
    m = Math.min(m, p);
    o = Math.min(o, m);
  }
  return { durationO: o, durationM: m, durationP: p };
}

// ---------- tree helpers ----------

export function childrenOf(
  plan: Plan,
  parentId: string | null,
  workstreamId?: string
): PlanActivity[] {
  return plan.activities.filter(
    (a) => a.parentId === parentId && (parentId !== null || a.workstreamId === workstreamId)
  );
}

export const hasChildren = (plan: Plan, id: string) =>
  plan.activities.some((a) => a.parentId === id);

export function descendantIds(plan: Plan, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const a of plan.activities) {
      if (a.parentId === cur && !out.has(a.id)) {
        out.add(a.id);
        stack.push(a.id);
      }
    }
  }
  return out;
}

/**
 * Assigns WBS codes from tree position: workstream n -> "n", its top-level
 * activities "n.1", "n.2", children "n.1.1" ... Display order is array order.
 * Returns a new plan with activities sorted into depth-first display order.
 */
export function renumber(plan: Plan): Plan {
  const byId = new Map(plan.activities.map((a) => [a.id, a]));
  const ordered: PlanActivity[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string | null, wsId: string, prefix: string) => {
    let i = 0;
    for (const a of plan.activities) {
      const isChild =
        parentId === null
          ? a.parentId === null && a.workstreamId === wsId
          : a.parentId === parentId;
      if (!isChild || seen.has(a.id)) continue;
      i += 1;
      seen.add(a.id);
      const code = `${prefix}.${i}`;
      // An activity whose code did not change stays the SAME object, so a screen that memoises rows re-renders only what changed.
      const own = byId.get(a.id)!;
      ordered.push(own.wbsCode === code ? own : { ...own, wbsCode: code });
      walk(a.id, wsId, code);
    }
  };
  plan.workstreams.forEach((w, idx) => walk(null, w.id, String(idx + 1)));
  // Anything unreachable (orphaned by bad data) is kept at the end so it is visible, not lost.
  for (const a of plan.activities) if (!seen.has(a.id)) ordered.push({ ...a, wbsCode: "?" });
  return { workstreams: plan.workstreams, activities: ordered };
}

// ---------- editing operations (immutable; always return a renumbered plan) ----------

const blankActivity = (workstreamId: string, processGroup: ProcessGroup): PlanActivity => ({
  id: newId(),
  workstreamId,
  parentId: null,
  wbsCode: "",
  name: "New activity",
  description: "",
  deliverable: "",
  processGroup,
  durationO: 1,
  durationM: 2,
  durationP: 4,
  effortHours: null,
  ownerRole: "",
  isMilestone: false,
  isGate: false,
  standardKey: null,
  dependencies: [],
});

export function addWorkstream(plan: Plan, name = "New workstream"): Plan {
  const ws: PlanWorkstream = { id: newId("new-ws"), name, description: "" };
  return renumber({ ...plan, workstreams: [...plan.workstreams, ws] });
}

export function renameWorkstream(plan: Plan, id: string, name: string): Plan {
  const n = name.trim();
  if (!n) throw new PlanOpError("Workstream name cannot be empty");
  return {
    ...plan,
    workstreams: plan.workstreams.map((w) => (w.id === id ? { ...w, name: n } : w)),
  };
}

export function deleteWorkstream(plan: Plan, id: string): Plan {
  const doomed = plan.activities.filter((a) => a.workstreamId === id);
  const locked = doomed.find((a) => a.standardKey);
  if (locked)
    throw new PlanOpError(
      `"${locked.name}" is a required PMBOK artifact. Move it to another workstream before deleting this one.`
    );
  const ids = new Set(doomed.map((a) => a.id));
  return renumber({
    workstreams: plan.workstreams.filter((w) => w.id !== id),
    activities: plan.activities.filter((a) => !ids.has(a.id)).map((a) => stripDeps(a, ids)),
  });
}

function stripDeps(a: PlanActivity, removed: Set<string>): PlanActivity {
  const deps = a.dependencies.filter((d) => !removed.has(d.predecessorId));
  return deps.length === a.dependencies.length ? a : { ...a, dependencies: deps };
}

export function moveWorkstream(plan: Plan, id: string, toIndex: number): Plan {
  const from = plan.workstreams.findIndex((w) => w.id === id);
  if (from < 0) throw new PlanOpError("Workstream not found");
  const list = [...plan.workstreams];
  const [w] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(toIndex, list.length)), 0, w);
  return renumber({ ...plan, workstreams: list });
}

export interface AddActivityOptions {
  workstreamId: string;
  parentId?: string | null;
  /** Insert directly after this sibling; otherwise append to the parent's children. */
  afterId?: string | null;
  processGroup?: ProcessGroup;
  fields?: Partial<PlanActivity>;
}

export function addActivity(plan: Plan, opts: AddActivityOptions): { plan: Plan; id: string } {
  if (!plan.workstreams.some((w) => w.id === opts.workstreamId))
    throw new PlanOpError("Workstream not found");
  const parent = opts.parentId ? plan.activities.find((a) => a.id === opts.parentId) : null;
  if (opts.parentId && !parent) throw new PlanOpError("Parent activity not found");
  const workstreamId = parent ? parent.workstreamId : opts.workstreamId;
  const group = opts.processGroup ?? parent?.processGroup ?? "EXECUTING";
  const created: PlanActivity = {
    ...blankActivity(workstreamId, group),
    ...opts.fields,
    workstreamId,
    parentId: parent?.id ?? null,
    processGroup: opts.fields?.processGroup ?? group,
  };
  if (created.isMilestone) Object.assign(created, { durationO: 0, durationM: 0, durationP: 0 });

  const list = [...plan.activities];
  if (opts.afterId) {
    const after = list.findIndex((a) => a.id === opts.afterId);
    if (after < 0) throw new PlanOpError("Sibling not found");
    // Insert after the sibling's whole subtree so the sibling's children stay with it.
    const skip = descendantIds({ ...plan, activities: list }, opts.afterId);
    let at = after + 1;
    while (at < list.length && skip.has(list[at].id)) at++;
    list.splice(at, 0, created);
  } else {
    list.push(created);
  }
  return { plan: renumber({ ...plan, activities: list }), id: created.id };
}

export function updateActivity(plan: Plan, id: string, patch: Partial<PlanActivity>): Plan {
  const cur = plan.activities.find((a) => a.id === id);
  if (!cur) throw new PlanOpError("Activity not found");
  if (patch.name !== undefined && !patch.name.trim())
    throw new PlanOpError("Activity name cannot be empty");
  let next: PlanActivity = { ...cur, ...patch, id: cur.id, standardKey: cur.standardKey };
  if (patch.isMilestone === true) next = { ...next, durationO: 0, durationM: 0, durationP: 0 };
  if (patch.isMilestone === false && next.durationM === 0)
    next = { ...next, durationO: 1, durationM: 2, durationP: 4 };
  if (next.isGate && !next.isMilestone)
    next = { ...next, isMilestone: true, durationO: 0, durationM: 0, durationP: 0 };
  const edited = (["durationO", "durationM", "durationP"] as const).find(
    (k) => patch[k] !== undefined
  );
  if (edited && !next.isMilestone) next = { ...next, ...normalizeDurations(next, edited) };
  return { ...plan, activities: plan.activities.map((a) => (a.id === id ? next : a)) };
}

export function deleteActivity(plan: Plan, id: string): Plan {
  if (!plan.activities.some((a) => a.id === id)) throw new PlanOpError("Activity not found");
  const gone = descendantIds(plan, id);
  gone.add(id);
  const locked = plan.activities.find((a) => gone.has(a.id) && a.standardKey);
  if (locked)
    throw new PlanOpError(
      `"${locked.name}" is a required PMBOK artifact and cannot be deleted. You can rename or edit it.`
    );
  return renumber({
    ...plan,
    activities: plan.activities.filter((a) => !gone.has(a.id)).map((a) => stripDeps(a, gone)),
  });
}

/**
 * Move/reparent/reorder. `index` is the position among the new parent's
 * children. Moving into another workstream moves the whole subtree with it.
 */
export function moveActivity(
  plan: Plan,
  id: string,
  target: { workstreamId: string; parentId: string | null; index: number }
): Plan {
  const moving = plan.activities.find((a) => a.id === id);
  if (!moving) throw new PlanOpError("Activity not found");
  if (!plan.workstreams.some((w) => w.id === target.workstreamId))
    throw new PlanOpError("Workstream not found");
  const subtree = descendantIds(plan, id);
  if (target.parentId && (target.parentId === id || subtree.has(target.parentId))) {
    throw new PlanOpError("An activity cannot be moved inside itself");
  }
  const parent = target.parentId ? plan.activities.find((a) => a.id === target.parentId) : null;
  if (target.parentId && !parent) throw new PlanOpError("Target parent not found");
  const workstreamId = parent ? parent.workstreamId : target.workstreamId;

  const moved = new Set([id, ...subtree]);
  const rest = plan.activities.filter((a) => !moved.has(a.id));
  const block = plan.activities
    .filter((a) => moved.has(a.id))
    .map((a) =>
      a.id === id ? { ...a, parentId: parent?.id ?? null, workstreamId } : { ...a, workstreamId }
    );

  // Position: before the sibling currently at `index` (among the new parent's children), else after the last sibling's subtree.
  const siblings = rest.filter(
    (a) => a.parentId === (parent?.id ?? null) && (parent ? true : a.workstreamId === workstreamId)
  );
  const clamped = Math.max(0, Math.min(target.index, siblings.length));
  let insertAt: number;
  if (clamped < siblings.length) {
    insertAt = rest.findIndex((a) => a.id === siblings[clamped].id);
  } else if (siblings.length) {
    const last = siblings[siblings.length - 1];
    const skip = descendantIds({ ...plan, activities: rest }, last.id);
    insertAt = rest.findIndex((a) => a.id === last.id) + 1;
    while (insertAt < rest.length && skip.has(rest[insertAt].id)) insertAt++;
  } else {
    insertAt = parent ? rest.findIndex((a) => a.id === parent.id) + 1 : rest.length;
  }
  const activities = [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
  return renumber({ ...plan, activities });
}

/** Indent: make the activity the last child of its previous sibling. */
export function indentActivity(plan: Plan, id: string): Plan {
  const a = plan.activities.find((x) => x.id === id);
  if (!a) throw new PlanOpError("Activity not found");
  const sibs = childrenOf(plan, a.parentId, a.workstreamId);
  const i = sibs.findIndex((s) => s.id === id);
  if (i <= 0) throw new PlanOpError("There is no previous activity to nest under");
  const prev = sibs[i - 1];
  return moveActivity(plan, id, {
    workstreamId: a.workstreamId,
    parentId: prev.id,
    index: childrenOf(plan, prev.id).length,
  });
}

/** Outdent: become a sibling right after the current parent. */
export function outdentActivity(plan: Plan, id: string): Plan {
  const a = plan.activities.find((x) => x.id === id);
  if (!a) throw new PlanOpError("Activity not found");
  if (!a.parentId) throw new PlanOpError("Already at the top level");
  const parent = plan.activities.find((x) => x.id === a.parentId)!;
  const sibs = childrenOf(plan, parent.parentId, parent.workstreamId);
  const at = sibs.findIndex((s) => s.id === parent.id);
  return moveActivity(plan, id, {
    workstreamId: parent.workstreamId,
    parentId: parent.parentId,
    index: at + 1,
  });
}

// ---------- dependencies ----------

export function setDependency(
  plan: Plan,
  successorId: string,
  dep: { predecessorId: string; type: DependencyType; lagDays: number }
): Plan {
  const succ = plan.activities.find((a) => a.id === successorId);
  const pred = plan.activities.find((a) => a.id === dep.predecessorId);
  if (!succ || !pred) throw new PlanOpError("Activity not found");
  if (succ.id === pred.id) throw new PlanOpError("An activity cannot depend on itself");
  if (!Number.isInteger(dep.lagDays))
    throw new PlanOpError("Lag must be a whole number of working days");
  const existing = succ.dependencies.find((d) => d.predecessorId === pred.id);
  // Editing an existing link can't introduce a cycle; adding a new one might.
  if (!existing && wouldCreateCycle(plan.activities, pred.id, succ.id)) {
    throw new PlanOpError(
      `Circular dependency: ${pred.wbsCode} ${pred.name} already depends (directly or indirectly) on ${succ.wbsCode} ${succ.name}`
    );
  }
  const next: PlanDependency = { predecessorId: pred.id, type: dep.type, lagDays: dep.lagDays };
  return {
    ...plan,
    activities: plan.activities.map((a) =>
      a.id === succ.id
        ? {
            ...a,
            dependencies: existing
              ? a.dependencies.map((d) => (d.predecessorId === pred.id ? next : d))
              : [...a.dependencies, next],
          }
        : a
    ),
  };
}

export function removeDependency(plan: Plan, successorId: string, predecessorId: string): Plan {
  return {
    ...plan,
    activities: plan.activities.map((a) =>
      a.id === successorId
        ? { ...a, dependencies: a.dependencies.filter((d) => d.predecessorId !== predecessorId) }
        : a
    ),
  };
}

// ---------- validation ----------

export interface PlanIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  activityId?: string;
}

/**
 * Full structural validation. Errors block saving/continuing; warnings are
 * shown but allowed. Includes the circular-dependency check (naming the cycle).
 */
export function validatePlan(plan: Plan, requiredStandardKeys: string[] = []): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const err = (code: string, message: string, activityId?: string) =>
    issues.push({ severity: "error", code, message, activityId });
  const warn = (code: string, message: string, activityId?: string) =>
    issues.push({ severity: "warning", code, message, activityId });

  const wsIds = new Set<string>();
  for (const w of plan.workstreams) {
    if (wsIds.has(w.id)) err("DUP_WORKSTREAM", `Duplicate workstream id ${w.id}`);
    wsIds.add(w.id);
  }
  const byId = new Map<string, PlanActivity>();
  for (const a of plan.activities) {
    if (byId.has(a.id)) err("DUP_ACTIVITY", `Duplicate activity id ${a.id}`, a.id);
    byId.set(a.id, a);
  }

  for (const a of plan.activities) {
    const label = `${a.wbsCode} ${a.name}`;
    if (!wsIds.has(a.workstreamId))
      err("UNKNOWN_WORKSTREAM", `${label}: workstream does not exist`, a.id);
    if (a.parentId) {
      const p = byId.get(a.parentId);
      if (!p) err("UNKNOWN_PARENT", `${label}: parent does not exist`, a.id);
      else if (p.workstreamId !== a.workstreamId)
        err("PARENT_WORKSTREAM", `${label}: parent is in a different workstream`, a.id);
    }
    // hierarchy loop
    const seen = new Set<string>([a.id]);
    for (let cur = a.parentId; cur; cur = byId.get(cur)?.parentId ?? null) {
      if (seen.has(cur)) {
        err("HIERARCHY_CYCLE", `${label}: parent chain loops`, a.id);
        break;
      }
      seen.add(cur);
    }
    if (!(a.durationO <= a.durationM && a.durationM <= a.durationP))
      err(
        "DURATION_ORDER",
        `${label}: durations must satisfy optimistic <= most likely <= pessimistic`,
        a.id
      );
    if (a.isMilestone && (a.durationO || a.durationM || a.durationP))
      err("MILESTONE_DURATION", `${label}: a milestone must have zero duration`, a.id);
    if (a.isGate && !a.isMilestone)
      err("GATE_NOT_MILESTONE", `${label}: an approval gate must be a milestone`, a.id);
    const leaf = !plan.activities.some((c) => c.parentId === a.id);
    if (leaf && !a.isMilestone && a.durationM <= 0)
      err(
        "ZERO_DURATION",
        `${label}: a task needs a duration above zero (or mark it as a milestone)`,
        a.id
      );
    if (!leaf && a.dependencies.length)
      warn(
        "SUMMARY_DEPENDENCY",
        `${label}: summary activity has its own dependencies; its dates come from its children`,
        a.id
      );

    const preds = new Set<string>();
    for (const d of a.dependencies) {
      if (d.predecessorId === a.id) err("SELF_DEPENDENCY", `${label}: depends on itself`, a.id);
      else if (!byId.has(d.predecessorId))
        err("UNKNOWN_PREDECESSOR", `${label}: predecessor does not exist`, a.id);
      if (preds.has(d.predecessorId)) err("DUP_DEPENDENCY", `${label}: duplicate dependency`, a.id);
      preds.add(d.predecessorId);
    }
    if (leaf && !a.isMilestone && !a.ownerRole.trim())
      warn("NO_OWNER", `${label}: no suggested owner role`, a.id);
  }

  // Only run the (more expensive) cycle check on otherwise-resolvable links.
  const resolvable = plan.activities.map((a) => ({
    ...a,
    dependencies: a.dependencies.filter(
      (d) => byId.has(d.predecessorId) && d.predecessorId !== a.id
    ),
  }));
  try {
    assertAcyclic(resolvable);
  } catch (e) {
    err("CIRCULAR_DEPENDENCY", (e as Error).message);
  }

  const present = new Set(plan.activities.map((a) => a.standardKey).filter(Boolean));
  for (const key of requiredStandardKeys) {
    if (!present.has(key)) err("MISSING_STANDARD", `Required PMBOK item is missing (${key})`);
  }
  return issues;
}

export const hasErrors = (issues: PlanIssue[]) => issues.some((i) => i.severity === "error");

/** Summary stats for the editor header. */
export function planStats(plan: Plan) {
  const leaves = plan.activities.filter((a) => !hasChildren(plan, a.id));
  return {
    workstreams: plan.workstreams.length,
    activities: plan.activities.length,
    leafTasks: leaves.filter((a) => !a.isMilestone).length,
    milestones: plan.activities.filter((a) => a.isMilestone).length,
    gates: plan.activities.filter((a) => a.isGate).length,
    totalMostLikelyDays: leaves.reduce((s, a) => s + a.durationM, 0),
    totalPertDays: leaves.reduce(
      (s, a) => s + pertExpected(a.durationO, a.durationM, a.durationP),
      0
    ),
  };
}

// ---------- id remapping after save ----------

/**
 * After an autosave, rows created in the editor (`new-...` ids) get real
 * database ids. The server returns the saved plan in the same order we sent
 * it, so `saved[i]` corresponds to `sent[i]`. This builds the old-id -> new-id
 * map and applies it to the CURRENT editor plan, which may have been edited
 * since the save started (so we must not simply replace it).
 */
export function idRemap(
  sent: Plan,
  saved: Plan
): { ws: Map<string, string>; act: Map<string, string> } {
  const ws = new Map<string, string>();
  const act = new Map<string, string>();
  sent.workstreams.forEach((w, i) => {
    if (saved.workstreams[i]) ws.set(w.id, saved.workstreams[i].id);
  });
  sent.activities.forEach((a, i) => {
    if (saved.activities[i]) act.set(a.id, saved.activities[i].id);
  });
  return { ws, act };
}

export function applyIdRemap(
  plan: Plan,
  map: { ws: Map<string, string>; act: Map<string, string> }
): Plan {
  const w = (id: string) => map.ws.get(id) ?? id;
  const a = (id: string) => map.act.get(id) ?? id;
  return {
    workstreams: plan.workstreams.map((x) => ({ ...x, id: w(x.id) })),
    activities: plan.activities.map((x) => ({
      ...x,
      id: a(x.id),
      workstreamId: w(x.workstreamId),
      parentId: x.parentId ? a(x.parentId) : null,
      dependencies: x.dependencies.map((d) => ({ ...d, predecessorId: a(d.predecessorId) })),
    })),
  };
}
