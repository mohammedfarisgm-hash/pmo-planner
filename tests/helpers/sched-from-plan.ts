import type { Plan } from "@/lib/plan/types";
import { GATE_KEYS, RUN_UNTIL_CLOSURE_KEYS } from "@/lib/plan/standard";
import type { SchedActivity } from "@/lib/scheduler";

/** The scheduler's activities for a plan, mapped the way the server's `prepare` does it. */
export function schedFromPlan(plan: Plan): SchedActivity[] {
  return plan.activities.map((a) => ({
    id: a.id,
    parentId: a.parentId,
    name: a.name,
    wbsCode: a.wbsCode,
    workstreamId: a.workstreamId,
    durationO: a.durationO,
    durationM: a.durationM,
    durationP: a.durationP,
    isMilestone: a.isMilestone,
    isGate: a.isGate,
    protected: !!a.standardKey,
    closing: a.processGroup === "CLOSING",
    startNoEarlierThan: a.startNoEarlierThan ?? null,
    eventDay: a.eventDay ?? null,
    finishBeforeEvent: !!a.finishBeforeEvent,
    heldToLastEventDay: !!a.heldToLastEventDay,
    spanTo:
      a.standardKey && RUN_UNTIL_CLOSURE_KEYS.includes(a.standardKey)
        ? (plan.activities.find((x) => x.standardKey === GATE_KEYS.closure)?.id ?? null)
        : null,
    dependencies: a.dependencies.map((d) => ({ ...d })),
  }));
}
