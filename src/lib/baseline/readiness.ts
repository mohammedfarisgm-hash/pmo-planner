import type { RaciViolation } from "@/lib/raci/model";
import type { PlanIssue } from "@/lib/plan/ops";
import type { ScheduleConflict } from "@/lib/scheduler";

/**
 * "Approve & Baseline" readiness. Pure.
 *
 * Everything below MUST be fixed before a baseline can be set, and the list says what to fix:
 *  - the plan itself is invalid (errors from `validatePlan`),
 *  - RACI violations (one Accountable and at least one Responsible per activity and gate),
 *  - a gate with no approver saved,
 *  - there is no schedule (the timeline is incomplete, or the plan cannot be scheduled: a cycle),
 *  - a scheduling conflict that is not simply "the finish date is missed".
 *
 * The ONE thing that can be acknowledged instead of fixed is a missed finish date: the plan needs more
 * working days than the window has. It needs a written reason, which is saved in the baseline and audited.
 */

export type BlockerKind =
  | "PLAN_INVALID"
  | "RACI"
  | "GATE_APPROVER"
  | "NO_SCHEDULE"
  | "SCHEDULE_CONFLICT"
  | "MISSED_FINISH"
  | "PENDING_REPLAN";

export interface Blocker {
  kind: BlockerKind;
  /** One line a person can act on. */
  message: string;
  /** Where to fix it: a wizard step or workspace tab. */
  fixIn: "plan" | "timeline" | "schedule" | "raci" | "gates" | "replan";
  activityIds: string[];
}

export interface ScheduleReadiness {
  ready: boolean;
  notReadyReason: string | null;
  conflicts: readonly ScheduleConflict[];
  fits: boolean | null;
  shortfallDays: number;
  projectedFinish: string | null;
  requestedFinish: string | null;
}

export interface ReadinessInput {
  planIssues: readonly PlanIssue[];
  raciViolations: readonly RaciViolation[];
  gates: readonly {
    id: string;
    code: string;
    name: string;
    approverStakeholderId: string | null;
  }[];
  schedule: ScheduleReadiness;
  /**
   * Re-baselining only: how many activities the facts have moved since the plan was last accepted. A new
   * baseline records the accepted plan, so those changes must be confirmed first.
   */
  pendingReplanChanges?: number;
}

export interface Readiness {
  /** Must be fixed; none of these can be acknowledged. */
  blockers: Blocker[];
  /** Present when the finish date is missed: allowed only with a written reason. */
  missedFinish: Blocker | null;
  /** True when nothing blocks and no acknowledgement is needed. */
  canApprove: boolean;
  /** True when nothing blocks, but a reason is needed for the missed finish. */
  needsAcknowledgement: boolean;
}

export const MIN_REASON_LENGTH = 10;
export const MAX_REASON_LENGTH = 2000;

/** A reason is written text: trimmed, at least a few words long, not absurdly long. */
export function reasonError(reason: unknown): string | null {
  if (typeof reason !== "string") return "Write a reason.";
  const r = reason.trim();
  if (r.length < MIN_REASON_LENGTH)
    return `Write a reason of at least ${MIN_REASON_LENGTH} characters.`;
  if (r.length > MAX_REASON_LENGTH) return `Keep the reason under ${MAX_REASON_LENGTH} characters.`;
  return null;
}

export function checkBaselineReadiness(input: ReadinessInput): Readiness {
  const blockers: Blocker[] = [];

  const planErrors = input.planIssues.filter((i) => i.severity === "error");
  if (planErrors.length)
    blockers.push({
      kind: "PLAN_INVALID",
      message: `The plan has ${planErrors.length} error${planErrors.length === 1 ? "" : "s"}: ${planErrors
        .slice(0, 3)
        .map((i) => i.message)
        .join(" ")}${planErrors.length > 3 ? " ..." : ""}`,
      fixIn: "plan",
      activityIds: planErrors.flatMap((i) => (i.activityId ? [i.activityId] : [])),
    });

  for (const v of input.raciViolations)
    blockers.push({ kind: "RACI", message: v.message, fixIn: "raci", activityIds: [v.activityId] });

  for (const g of input.gates)
    if (!g.approverStakeholderId)
      blockers.push({
        kind: "GATE_APPROVER",
        message: `${`${g.code} ${g.name}`.trim()}: choose who approves this gate.`,
        fixIn: "gates",
        activityIds: [g.id],
      });

  if ((input.pendingReplanChanges ?? 0) > 0)
    blockers.push({
      kind: "PENDING_REPLAN",
      message: `${input.pendingReplanChanges} activit${input.pendingReplanChanges === 1 ? "y has" : "ies have"} moved since the plan was last accepted. Review and confirm the re-plan first.`,
      fixIn: "replan",
      activityIds: [],
    });

  const s = input.schedule;
  let missedFinish: Blocker | null = null;
  if (!s.ready) {
    blockers.push({
      kind: "NO_SCHEDULE",
      message: s.notReadyReason ?? "There is no schedule yet.",
      fixIn: "timeline",
      activityIds: [],
    });
  } else {
    // Missing the finish date is the only conflict that can be acknowledged. Negative float is the same
    // problem seen per activity, so it is covered by the acknowledgement unless the plan otherwise fits.
    for (const c of s.conflicts) {
      if (c.severity !== "error") continue;
      if (c.kind === "finish_at_risk") continue;
      if (c.kind === "negative_float" && s.fits === false) continue;
      blockers.push({
        kind: "SCHEDULE_CONFLICT",
        message: c.message,
        fixIn: "schedule",
        activityIds: c.activityIds,
      });
    }
    if (s.fits === false)
      missedFinish = {
        kind: "MISSED_FINISH",
        message: `The plan finishes on ${s.projectedFinish}, ${s.shortfallDays} working day${s.shortfallDays === 1 ? "" : "s"} after the requested finish of ${s.requestedFinish}.`,
        fixIn: "schedule",
        activityIds: [],
      };
  }

  return {
    blockers,
    missedFinish,
    canApprove: blockers.length === 0 && !missedFinish,
    needsAcknowledgement: blockers.length === 0 && !!missedFinish,
  };
}
