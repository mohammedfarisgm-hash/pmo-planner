import { afterGoLive } from "@/lib/scheduler/event";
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

/**
 * Brings the plan's execution activities in line with an event of `days` days (0 = no event: they are removed).
 * Never touches activities the user wrote themselves.
 */
export function syncExecutionActivities(
  input: Plan,
  days: number,
  name: (n: number) => string = executeDayName
): ExecutionSync {
  const wanted = Math.max(0, Math.min(MAX_EVENT_DAYS, Math.floor(days)));
  const goLive = input.activities.find((a) => a.standardKey === GATE_KEYS.golive);
  if (!goLive) return { plan: input, added: [], removed: [] };

  const marked = input.activities.filter((a) => a.eventDay);
  const reach = afterGoLive(input.activities, goLive.id);
  const parents = new Set(input.activities.map((a) => a.parentId).filter((v): v is string => !!v));
  const ownDelivery = input.activities.filter(
    (a) => reach.has(a.id) && !a.eventDay && !a.isGate && !a.standardKey && !parents.has(a.id)
  );
  // Delivery work the user wrote is the execution: add nothing next to it. (Marked days are still kept in line.)
  const add = wanted > 0 && ownDelivery.length === 0;

  const have = new Set(marked.map((a) => a.eventDay as number));
  const drop = new Set(marked.filter((a) => (a.eventDay as number) > wanted).map((a) => a.id));
  const missing: number[] = [];
  if (add || marked.length > 0) for (let n = 1; n <= wanted; n++) if (!have.has(n)) missing.push(n);
  if (drop.size === 0 && missing.length === 0) return { plan: input, added: [], removed: [] };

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
  plan = renumber(ensureStandardItems(plan));
  return {
    plan,
    added,
    removed: input.activities.filter((a) => drop.has(a.id)).map((a) => a.name),
  };
}
