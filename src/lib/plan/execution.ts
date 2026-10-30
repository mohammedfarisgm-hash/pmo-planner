import { afterGoLive } from "@/lib/scheduler/event";
import { findCycle } from "./graph";
import { newId, renumber } from "./ops";
import { ensureStandardItems, GATE_KEYS } from "./standard";
import type { Plan, PlanActivity } from "./types";

/**
 * Execution activities: the work of the event itself, one "Execute Day N" activity per event day.
 *
 * They are stored by day NUMBER (`eventDay`), never by date, so a plan reused for another event is pinned to that
 * event's own days. Pure: the scheduler turns the number into a pin on the event's Nth day.
 *
 * A plan that already has delivery work after Go-Live Approval of its own (anything that is not a standard item or a
 * gate) is left alone: it has execution activities. Otherwise they are added, wired to Go-Live Approval, and the closing
 * items are re-wired to wait for them (`ensureStandardItems`).
 */

/** The longest event the plan can be pinned to day by day. */
export const MAX_EVENT_DAYS = 60;

export const EVENT_DELIVERY_WORKSTREAM = "Event Delivery";

export interface ExecutionNames {
  /** Name of day `n`. */
  day: (n: number) => string;
}

export const executeDayName = (n: number) => `Execute Day ${n}`;
export const goLiveDayName = () => "Go-live day";

export interface ExecutionSync {
  plan: Plan;
  added: string[];
  removed: string[];
}

const EXECUTE_DAY = /^execute\s+day\s+(\d{1,2})\b/i;

/**
 * Recognises the execution days a model wrote itself ("Execute Day 1", "Execute Day 2", ... after Go-Live Approval) and
 * marks them with their day number, exactly like the ones this module adds. Only leaf work that follows Go-Live and is
 * neither a gate nor a standard item; a number is taken once. Returns the same plan when there is nothing to mark.
 */
export function adoptExecutionDays(plan: Plan): Plan {
  const goLive = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive);
  if (!goLive) return plan;
  const reach = afterGoLive(plan.activities, goLive.id);
  const parents = new Set(plan.activities.map((a) => a.parentId).filter((v): v is string => !!v));
  const taken = new Set(plan.activities.filter((a) => a.eventDay).map((a) => a.eventDay as number));
  let changed = false;
  const activities = plan.activities.map((a) => {
    if (a.eventDay || !reach.has(a.id) || a.isGate || a.standardKey || parents.has(a.id)) return a;
    const m = EXECUTE_DAY.exec(a.name.trim());
    const n = m ? Number(m[1]) : 0;
    if (n < 1 || n > MAX_EVENT_DAYS || taken.has(n)) return a;
    taken.add(n);
    changed = true;
    return { ...a, eventDay: n };
  });
  return changed ? { ...plan, activities } : plan;
}

/**
 * The execution days of an event happen on consecutive calendar days, so they must not wait for one another through the
 * working calendar (a "Day 2" chained after "Day 1" would be pushed over a weekend). Each execution day waits for what
 * the chain waited for (the set-up), and whatever followed an execution day (tear-down, the closing items) waits for ALL
 * of them. Returns the same plan when it is already so, or when rewiring would make a loop.
 */
export function normalizeExecutionLinks(plan: Plan): Plan {
  const exec = plan.activities.filter((a) => a.eventDay);
  if (exec.length === 0) return plan;
  const isExec = new Set(exec.map((a) => a.id));
  const byId = new Map(plan.activities.map((a) => [a.id, a]));
  // The links an execution day really waits for: those of the chain of execution days before it.
  const resolved = (
    id: string,
    seen = new Set<string>()
  ): Plan["activities"][number]["dependencies"] => {
    const out: Plan["activities"][number]["dependencies"] = [];
    for (const d of byId.get(id)!.dependencies) {
      if (isExec.has(d.predecessorId)) {
        if (seen.has(d.predecessorId)) continue;
        seen.add(d.predecessorId);
        out.push(...resolved(d.predecessorId, seen));
      } else out.push(d);
    }
    return out;
  };
  const same = (x: { predecessorId: string }[], y: { predecessorId: string }[]) =>
    x.length === y.length && x.every((d, i) => d.predecessorId === y[i].predecessorId);
  let changed = false;
  const activities = plan.activities.map((a) => {
    let deps = a.dependencies;
    if (isExec.has(a.id)) {
      const seen = new Set<string>();
      deps = resolved(a.id).filter((d) => !seen.has(d.predecessorId) && seen.add(d.predecessorId));
    } else if (deps.some((d) => isExec.has(d.predecessorId))) {
      const have = new Set(deps.map((d) => d.predecessorId));
      deps = [
        ...deps,
        ...exec
          .filter((e) => !have.has(e.id))
          .map((e) => ({ predecessorId: e.id, type: "FS" as const, lagDays: 0 })),
      ];
    }
    if (same(deps, a.dependencies)) return a;
    changed = true;
    return { ...a, dependencies: deps.map((d) => ({ ...d })) };
  });
  if (!changed) return plan;
  const next = { ...plan, activities };
  return findCycle(next.activities) ? plan : next;
}

/**
 * Brings the plan's execution activities in line with an event of `days` days (0 = no event: they are removed; null =
 * there are no event dates to follow: only the days the plan already has are recognised and kept consecutive).
 * Never touches activities the user wrote themselves, other than marking ones named "Execute Day N".
 */
export function syncExecutionActivities(
  original: Plan,
  days: number | null,
  name: (n: number) => string = executeDayName
): ExecutionSync {
  const input = normalizeExecutionLinks(adoptExecutionDays(original));
  if (days === null) return { plan: input, added: [], removed: [] };
  const wanted = Math.max(0, Math.min(MAX_EVENT_DAYS, Math.floor(days)));
  const goLive = input.activities.find((a) => a.standardKey === GATE_KEYS.golive);
  if (!goLive) return { plan: input, added: [], removed: [] };

  const marked = input.activities.filter((a) => a.eventDay);
  const reach = afterGoLive(input.activities, goLive.id);
  const parents = new Set(input.activities.map((a) => a.parentId).filter((v): v is string => !!v));
  const ownDelivery = input.activities.filter(
    (a) =>
      reach.has(a.id) &&
      !a.eventDay &&
      !a.isGate &&
      !a.standardKey &&
      !parents.has(a.id) &&
      // Closing and monitoring work after delivery is not the delivery.
      a.processGroup === "EXECUTING"
  );
  // Delivery work the user wrote is the execution: add nothing next to it. (Marked days are still kept in line.)
  const add = wanted > 0 && ownDelivery.length === 0;

  const have = new Set(marked.map((a) => a.eventDay as number));
  const drop = new Set(marked.filter((a) => (a.eventDay as number) > wanted).map((a) => a.id));
  const missing: number[] = [];
  if (add || marked.length > 0) for (let n = 1; n <= wanted; n++) if (!have.has(n)) missing.push(n);
  if (drop.size === 0 && missing.length === 0) return { plan: input, added: [], removed: [] };
  // (A change to the recognised days alone is a change too: `plan` below starts from `input`.)

  let plan: Plan = {
    workstreams: [...input.workstreams],
    activities: input.activities
      .filter((a) => !drop.has(a.id))
      .map((a) => ({
        ...a,
        dependencies: a.dependencies.filter((d) => !drop.has(d.predecessorId)),
      })),
  };
  const added: string[] = [];
  if (missing.length > 0) {
    let ws =
      plan.workstreams.find((w) => marked.some((m) => m.workstreamId === w.id)) ??
      plan.workstreams.find(
        (w) => w.name.trim().toLowerCase() === EVENT_DELIVERY_WORKSTREAM.toLowerCase()
      );
    if (!ws) {
      ws = {
        id: newId("new-ws"),
        name: EVENT_DELIVERY_WORKSTREAM,
        description: "The event itself: one activity for each day it runs, held to that day.",
      };
      plan = { ...plan, workstreams: [...plan.workstreams, ws] };
    }
    const fresh: PlanActivity[] = missing.map((n) => ({
      id: newId(),
      workstreamId: ws!.id,
      parentId: null,
      wbsCode: "",
      name: name(n),
      description: "Runs on this day of the event, whatever day of the week it falls on.",
      deliverable: "",
      processGroup: "EXECUTING",
      durationO: 1,
      durationM: 1,
      durationP: 1,
      effortHours: null,
      ownerRole: "Project Manager",
      isMilestone: false,
      isGate: false,
      standardKey: null,
      dependencies: [{ predecessorId: goLive.id, type: "FS", lagDays: 0 }],
      eventDay: n,
    }));
    plan = { ...plan, activities: [...plan.activities, ...fresh] };
    added.push(...fresh.map((a) => a.name));
  }
  // The closing items wait for the delivery; also renumbers.
  plan = renumber(ensureStandardItems(normalizeExecutionLinks(plan)));
  return {
    plan,
    added,
    removed: input.activities.filter((a) => drop.has(a.id)).map((a) => a.name),
  };
}
