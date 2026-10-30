import { z } from "zod";
import {
  descendantIds,
  isNewId,
  renumber,
  setDependency,
  addActivity,
  deleteActivity,
} from "@/lib/plan/ops";
import { hasErrors, validatePlan, PlanOpError } from "@/lib/plan/ops";
import { ATTITUDES, scoreSchema } from "@/lib/stakeholders/model";
import { RACI_ROLES } from "@/lib/raci/model";
import { calendarDaysBetween, isValidDay } from "@/lib/scheduler/calendar";
import { MAX_EVENT_DAYS } from "@/lib/plan/execution";
import { DEPENDENCY_TYPES, PROCESS_GROUPS, type Plan, type PlanActivity } from "@/lib/plan/types";

/**
 * Change control after a baseline: the operations a change request can contain, and a pure function
 * that applies them to the current plan. No I/O, no dates (the scheduler computes those).
 *
 * A request may
 *  - add activities (tasks, milestones or gates), with their links,
 *  - remove activities (with everything under them),
 *  - add, change or remove a dependency between activities,
 *  - add, edit or remove stakeholders, change who has which RACI role on an activity, and choose a
 *    gate's approver (these are applied by `applyGovernanceOps` in `governance.ts`).
 *
 * Activities a request adds are named by a request-local key that starts with `new-` (the same
 * convention as the plan editor, and a real id never starts that way). Operations run in the order
 * given; an added activity can only depend on activities that already exist or were added earlier in
 * the request. PMBOK standard items and gates cannot be removed, and work that has already started
 * cannot be removed or have children added (its progress history stays).
 */

export const MAX_CHANGE_OPS = 60;

const ref = z.string().min(1).max(100);
const newKey = z
  .string()
  .regex(/^new-[A-Za-z0-9_-]{1,40}$/, "An added activity needs a key that starts with new-");
const dependency = z.object({
  predecessorId: ref,
  type: z.enum(DEPENDENCY_TYPES),
  lagDays: z.number().int().min(-500).max(500),
});

export const addActivityOpSchema = z.object({
  op: z.literal("ADD_ACTIVITY"),
  id: newKey,
  workstreamId: ref,
  parentId: ref.nullable(),
  name: z.string().trim().min(1, "Name the new activity").max(200),
  description: z.string().max(4000).default(""),
  deliverable: z.string().max(1000).default(""),
  processGroup: z.enum(PROCESS_GROUPS).default("EXECUTING"),
  /** Working days. Ignored (zero) for milestones and gates. */
  duration: z.number().finite().min(0).max(2000),
  isMilestone: z.boolean().default(false),
  isGate: z.boolean().default(false),
  ownerRole: z.string().max(120).default(""),
  /** A stakeholder of this project, for a gate. Left empty, the engine suggests one at approval. */
  approverStakeholderId: ref.nullable().default(null),
  dependencies: z.array(dependency).max(20).default([]),
});

export const removeActivityOpSchema = z.object({
  op: z.literal("REMOVE_ACTIVITY"),
  activityId: ref,
});

export const setDependencyOpSchema = z.object({
  op: z.literal("SET_DEPENDENCY"),
  successorId: ref,
  predecessorId: ref,
  type: z.enum(DEPENDENCY_TYPES),
  lagDays: z.number().int().min(-500).max(500),
});

export const removeDependencyOpSchema = z.object({
  op: z.literal("REMOVE_DEPENDENCY"),
  successorId: ref,
  predecessorId: ref,
});

const stakeholderText = (max: number) => z.string().trim().max(max);
const stakeholderFields = {
  name: z.string().trim().min(1, "Give the stakeholder a name").max(160),
  roleTitle: stakeholderText(200),
  isExternal: z.boolean(),
  power: scoreSchema,
  interest: scoreSchema,
  attitude: z.enum(ATTITUDES),
  concerns: stakeholderText(2000),
  engagementStrategy: stakeholderText(2000),
  linkedUserId: ref.nullable(),
  contactEmail: z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === "" || z.email().safeParse(v).success, "Not a valid email address")
    .nullable(),
};

export const addStakeholderOpSchema = z.object({
  op: z.literal("ADD_STAKEHOLDER"),
  id: newKey,
  name: stakeholderFields.name,
  roleTitle: stakeholderFields.roleTitle.default(""),
  isExternal: stakeholderFields.isExternal.default(false),
  power: stakeholderFields.power,
  interest: stakeholderFields.interest,
  attitude: stakeholderFields.attitude.default("NEUTRAL"),
  concerns: stakeholderFields.concerns.default(""),
  engagementStrategy: stakeholderFields.engagementStrategy.default(""),
  linkedUserId: stakeholderFields.linkedUserId.default(null),
  contactEmail: stakeholderFields.contactEmail.default(null),
});

export const updateStakeholderOpSchema = z.object({
  op: z.literal("UPDATE_STAKEHOLDER"),
  stakeholderId: ref,
  changes: z
    .object(stakeholderFields)
    .partial()
    .refine((c) => Object.keys(c).length > 0, "Change at least one field"),
});

export const removeStakeholderOpSchema = z.object({
  op: z.literal("REMOVE_STAKEHOLDER"),
  stakeholderId: ref,
});

export const setRaciOpSchema = z.object({
  op: z.literal("SET_RACI"),
  activityId: ref,
  stakeholderId: ref,
  /** Null clears the person's role on the activity. Accountable moves: the previous one becomes Responsible. */
  role: z.enum(RACI_ROLES).nullable(),
});

export const setGateApproverOpSchema = z.object({
  op: z.literal("SET_GATE_APPROVER"),
  activityId: ref,
  stakeholderId: ref,
});

/**
 * Moves the event (or go-live / deadline day) after a baseline. Allowed whether or not the date was marked flexible:
 * that flag only decides whether moving it is OFFERED as a way out while planning. Like every change request it is
 * shown with its impact, needs the sponsor's decision, and writes a new baseline version.
 */
export const setEventDatesOpSchema = z.object({
  op: z.literal("SET_EVENT_DATES"),
  eventStartDate: z.string().refine(isValidDay, "Use a real date (YYYY-MM-DD)"),
  eventFinishDate: z.string().refine(isValidDay, "Use a real date (YYYY-MM-DD)"),
});

export const changeOpSchema = z.discriminatedUnion("op", [
  setEventDatesOpSchema,
  addActivityOpSchema,
  removeActivityOpSchema,
  setDependencyOpSchema,
  removeDependencyOpSchema,
  addStakeholderOpSchema,
  updateStakeholderOpSchema,
  removeStakeholderOpSchema,
  setRaciOpSchema,
  setGateApproverOpSchema,
]);
export type ChangeOp = z.infer<typeof changeOpSchema>;
export type SetEventDatesOp = z.infer<typeof setEventDatesOpSchema>;
export type AddActivityOp = z.infer<typeof addActivityOpSchema>;
export type AddStakeholderOp = z.infer<typeof addStakeholderOpSchema>;

export const changeOpsSchema = z
  .array(changeOpSchema)
  .min(1, "Add at least one change")
  .max(MAX_CHANGE_OPS);

/** A change cannot be applied. The message is safe to show. */
export class ChangeOpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChangeOpError";
  }
}

/** Validates untrusted input into operations. */
export function parseChangeOps(input: unknown): ChangeOp[] {
  const parsed = changeOpsSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (change ${Number(issue.path[0]) + 1})` : "";
    throw new ChangeOpError(`${issue?.message ?? "Invalid change"}${where}`);
  }
  const keys = parsed.data.flatMap((o) =>
    o.op === "ADD_ACTIVITY" || o.op === "ADD_STAKEHOLDER" ? [o.id] : []
  );
  if (new Set(keys).size !== keys.length)
    throw new ChangeOpError("Two added activities or stakeholders share a key.");
  const eventOps = parsed.data.filter((o) => o.op === "SET_EVENT_DATES");
  if (eventOps.length > 1) throw new ChangeOpError("Move the event once per request.");
  for (const o of eventOps)
    if (o.op === "SET_EVENT_DATES") {
      if (o.eventFinishDate < o.eventStartDate)
        throw new ChangeOpError("The event cannot finish before it starts.");
      if (calendarDaysBetween(o.eventStartDate, o.eventFinishDate) + 1 > MAX_EVENT_DAYS)
        throw new ChangeOpError(`The event can run at most ${MAX_EVENT_DAYS} days.`);
    }
  return parsed.data;
}

export interface ApplyOptions {
  /** Real id for an added activity (preview keeps the `new-` key). */
  idFor?: (key: string) => string;
  /** Activities with progress recorded: they cannot be removed or become a group. */
  startedIds: ReadonlySet<string>;
  /** Stakeholders of this project, and the keys of those the request adds (for a gate's approver). */
  stakeholderIds: ReadonlySet<string>;
  /** PMBOK keys the resulting plan must still contain. */
  requiredStandardKeys?: string[];
}

export interface ApplyResult {
  plan: Plan;
  added: { key: string; id: string; name: string }[];
  removed: { id: string; wbsCode: string; name: string }[];
  /** One plain line per operation, for the request page. */
  summary: string[];
  /** Links that disappear because the activity they pointed at is removed. */
  droppedLinks: string[];
}

const label = (a: Pick<PlanActivity, "wbsCode" | "name">) => `${a.wbsCode} ${a.name}`.trim();

/**
 * Applies the operations to a copy of the plan. Throws `ChangeOpError` naming the first operation that
 * cannot apply, or when the result would not be a valid plan.
 */
export function applyChangeOps(
  plan: Plan,
  ops: readonly ChangeOp[],
  opts: ApplyOptions
): ApplyResult {
  const idFor = opts.idFor ?? ((k: string) => k);
  const keyToId = new Map<string, string>();
  let cur = renumber(plan);
  const summary: string[] = [];
  const removed: ApplyResult["removed"] = [];
  const droppedLinks: string[] = [];
  const added: ApplyResult["added"] = [];

  const resolve = (id: string, n: number): string => {
    if (isNewId(id)) {
      const real = keyToId.get(id);
      if (!real)
        throw new ChangeOpError(
          `Change ${n}: ${id} is not an activity added earlier in this request.`
        );
      return real;
    }
    if (!cur.activities.some((a) => a.id === id))
      throw new ChangeOpError(`Change ${n}: that activity does not exist (any more).`);
    return id;
  };
  const find = (id: string) => cur.activities.find((a) => a.id === id)!;
  const wrap = <T>(n: number, fn: () => T): T => {
    try {
      return fn();
    } catch (e) {
      if (e instanceof PlanOpError) throw new ChangeOpError(`Change ${n}: ${e.message}`);
      throw e;
    }
  };

  ops.forEach((op, i) => {
    const n = i + 1;
    switch (op.op) {
      case "ADD_ACTIVITY": {
        if (!cur.workstreams.some((w) => w.id === op.workstreamId))
          throw new ChangeOpError(`Change ${n}: that workstream does not exist.`);
        const parentId = op.parentId ? resolve(op.parentId, n) : null;
        if (parentId) {
          const parent = find(parentId);
          if (parent.isMilestone || parent.isGate)
            throw new ChangeOpError(
              `Change ${n}: ${label(parent)} is a milestone or gate and cannot contain activities.`
            );
          const isLeaf = !cur.activities.some((a) => a.parentId === parentId);
          if (isLeaf && opts.startedIds.has(parentId))
            throw new ChangeOpError(
              `Change ${n}: ${label(parent)} has progress recorded, so activities cannot be added under it.`
            );
        }
        if (op.approverStakeholderId && !opts.stakeholderIds.has(op.approverStakeholderId))
          throw new ChangeOpError(
            `Change ${n}: that approver is not a stakeholder of this project.`
          );
        const milestone = op.isMilestone || op.isGate;
        const id = idFor(op.id);
        keyToId.set(op.id, id);
        const days = milestone ? 0 : op.duration;
        const res = wrap(n, () =>
          addActivity(cur, {
            workstreamId: op.workstreamId,
            parentId,
            processGroup: op.processGroup,
            fields: {
              id,
              name: op.name,
              description: op.description,
              deliverable: op.deliverable,
              ownerRole: op.ownerRole,
              isMilestone: milestone,
              isGate: op.isGate,
              durationO: days,
              durationM: days,
              durationP: days,
              standardKey: null,
              dependencies: [],
            },
          })
        );
        cur = res.plan;
        for (const d of op.dependencies) {
          const pred = resolve(d.predecessorId, n);
          cur = wrap(n, () =>
            setDependency(cur, id, { predecessorId: pred, type: d.type, lagDays: d.lagDays })
          );
        }
        const made = find(id);
        added.push({ key: op.id, id, name: made.name });
        summary.push(
          `Add ${op.isGate ? "gate" : milestone ? "milestone" : "activity"} "${made.name}" (${made.wbsCode})${
            milestone ? "" : `, ${days} working day${days === 1 ? "" : "s"}`
          }${op.dependencies.length ? `, ${op.dependencies.length} link${op.dependencies.length === 1 ? "" : "s"}` : ""}`
        );
        break;
      }
      case "REMOVE_ACTIVITY": {
        if (isNewId(op.activityId))
          throw new ChangeOpError(
            `Change ${n}: only activities that are already in the plan can be removed.`
          );
        const id = resolve(op.activityId, n);
        const target = find(id);
        const gone = descendantIds(cur, id);
        gone.add(id);
        const locked = [...gone].find(
          (g) => opts.startedIds.has(g) && !cur.activities.some((a) => a.parentId === g)
        );
        if (locked)
          throw new ChangeOpError(
            `Change ${n}: ${label(find(locked))} has progress recorded and cannot be removed.`
          );
        for (const a of cur.activities)
          if (!gone.has(a.id))
            for (const d of a.dependencies)
              if (gone.has(d.predecessorId))
                droppedLinks.push(
                  `${label(a)} no longer waits for ${label(find(d.predecessorId))}`
                );
        for (const g of gone) removed.push({ id: g, wbsCode: find(g).wbsCode, name: find(g).name });
        const subs = gone.size - 1;
        summary.push(
          `Remove "${target.name}" (${target.wbsCode})${subs ? ` and ${subs} activit${subs === 1 ? "y" : "ies"} under it` : ""}`
        );
        cur = wrap(n, () => deleteActivity(cur, id));
        break;
      }
      case "SET_DEPENDENCY": {
        const succ = resolve(op.successorId, n);
        const pred = resolve(op.predecessorId, n);
        const had = find(succ).dependencies.some((d) => d.predecessorId === pred);
        cur = wrap(n, () =>
          setDependency(cur, succ, { predecessorId: pred, type: op.type, lagDays: op.lagDays })
        );
        summary.push(
          `${had ? "Change" : "Add"} link: ${label(find(succ))} waits for ${label(find(pred))} (${op.type}${op.lagDays ? `, ${op.lagDays > 0 ? "+" : ""}${op.lagDays}d` : ""})`
        );
        break;
      }
      case "REMOVE_DEPENDENCY": {
        const succ = resolve(op.successorId, n);
        const pred = resolve(op.predecessorId, n);
        if (!find(succ).dependencies.some((d) => d.predecessorId === pred))
          throw new ChangeOpError(`Change ${n}: there is no such link to remove.`);
        summary.push(`Remove link: ${label(find(succ))} no longer waits for ${label(find(pred))}`);
        cur = {
          ...cur,
          activities: cur.activities.map((a) =>
            a.id === succ
              ? { ...a, dependencies: a.dependencies.filter((d) => d.predecessorId !== pred) }
              : a
          ),
        };
        break;
      }
      // Stakeholders, RACI and gate approvers do not touch the plan: see applyGovernanceOps.
      case "ADD_STAKEHOLDER":
      case "UPDATE_STAKEHOLDER":
      case "REMOVE_STAKEHOLDER":
      case "SET_RACI":
      case "SET_GATE_APPROVER":
        break;
      // The event dates live on the project, not in the plan: see `evaluate` in change-control.ts.
      case "SET_EVENT_DATES":
        break;
    }
  });

  const result = renumber(cur);
  // Codes shift after a removal; the names in the summary were taken at the time of each operation.
  const issues = validatePlan(result, opts.requiredStandardKeys ?? []);
  if (hasErrors(issues))
    throw new ChangeOpError(
      `The plan would have errors: ${issues
        .filter((x) => x.severity === "error")
        .slice(0, 3)
        .map((x) => x.message)
        .join(" ")}`
    );
  return { plan: result, added, removed, summary, droppedLinks };
}
