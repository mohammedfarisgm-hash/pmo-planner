import type { Plan } from "@/lib/plan/types";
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
    startNoEarlierThan: a.startNoEarlierThan ?? null,
    eventDay: a.eventDay ?? null,
    dependencies: a.dependencies.map((d) => ({ ...d })),
  }));
}
