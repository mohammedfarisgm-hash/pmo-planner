"use server";

import { requireActor } from "@/lib/auth/session";
import { answerForReader } from "@/server/reader-language";
import { ForbiddenError } from "@/lib/auth/permissions";
import { CalendarError, ScheduleError } from "@/lib/scheduler";
import type { Readiness } from "@/lib/baseline/readiness";
import type { BaselineDelta } from "@/lib/baseline/snapshot";
import type { ReadinessView, RescheduleView } from "@/lib/progress/view-types";
import {
  BaselineBlockedError,
  BaselineError,
  approveAndBaseline,
  compareBaselineVersions,
  loadBaselineReadiness,
  rebaseline,
} from "@/server/baseline";
import {
  TrackingError,
  applyScheduleChange,
  assignActivity,
  confirmReplan,
  loadProgressHistory,
  proposeScheduleChange,
  updateProgress,
} from "@/server/tracking";
import { setGateApprover, TimelineValidationError } from "@/server/schedule";

/** What every action here returns: data, or a message that is safe to show to the user. */
export interface TrackingActionResult<T = never> {
  ok: boolean;
  error?: string;
  data?: T;
  /** Set when approval was refused: the full list of what to fix. */
  readiness?: Pick<Readiness, "blockers" | "missedFinish" | "needsAcknowledgement">;
}

function plainError(e: unknown): TrackingActionResult<never> {
  if (e instanceof ForbiddenError)
    return {
      ok: false,
      error: e.message === "Forbidden" ? "You do not have permission to do that." : e.message,
    };
  if (e instanceof BaselineBlockedError)
    return {
      ok: false,
      error: e.message,
      readiness: {
        blockers: e.readiness.blockers,
        missedFinish: e.readiness.missedFinish,
        needsAcknowledgement: e.readiness.needsAcknowledgement,
      },
    };
  if (
    e instanceof BaselineError ||
    e instanceof TrackingError ||
    e instanceof TimelineValidationError ||
    e instanceof ScheduleError ||
    e instanceof CalendarError
  )
    return { ok: false, error: e.message };
  // Never leak internals (stack, SQL) to the browser.
  console.error("tracking action failed:", e);
  return { ok: false, error: "Something went wrong. Please try again." };
}

/** The same answer, said in the reader's language (the services write English; see `reader-language.ts`). */
const toError = async (e: unknown) => answerForReader(plainError(e));

export async function refreshReadinessAction(
  projectId: string
): Promise<TrackingActionResult<ReadinessView>> {
  try {
    return { ok: true, data: await loadBaselineReadiness(await requireActor(), projectId) };
  } catch (e) {
    return toError(e);
  }
}

/** Saves the suggested approver on every gate that has none. */
export async function acceptSuggestedApproversAction(
  projectId: string
): Promise<TrackingActionResult<ReadinessView>> {
  try {
    const actor = await requireActor();
    const r = await loadBaselineReadiness(actor, projectId);
    for (const g of r.gates)
      if (!g.approverStakeholderId && g.suggestedApproverId)
        await setGateApprover(actor, projectId, g.id, g.suggestedApproverId);
    return { ok: true, data: await loadBaselineReadiness(actor, projectId) };
  } catch (e) {
    return toError(e);
  }
}

export async function chooseApproverAction(
  projectId: string,
  gateId: string,
  stakeholderId: string | null
): Promise<TrackingActionResult<ReadinessView>> {
  try {
    const actor = await requireActor();
    await setGateApprover(actor, projectId, gateId, stakeholderId);
    return { ok: true, data: await loadBaselineReadiness(actor, projectId) };
  } catch (e) {
    return toError(e);
  }
}

export async function approveBaselineAction(
  projectId: string,
  acknowledgementReason?: string
): Promise<TrackingActionResult<{ version: number }>> {
  try {
    const r = await approveAndBaseline(await requireActor(), projectId, { acknowledgementReason });
    return { ok: true, data: r };
  } catch (e) {
    return toError(e);
  }
}

export async function rebaselineAction(
  projectId: string,
  reason: string,
  acknowledgementReason?: string
): Promise<TrackingActionResult<{ version: number }>> {
  try {
    const r = await rebaseline(await requireActor(), projectId, { reason, acknowledgementReason });
    return { ok: true, data: r };
  } catch (e) {
    return toError(e);
  }
}

export async function updateProgressAction(
  projectId: string,
  activityId: string,
  input: unknown
): Promise<TrackingActionResult<{ adjustments: string[] }>> {
  try {
    const r = await updateProgress(await requireActor(), projectId, activityId, input);
    return { ok: true, data: { adjustments: r.adjustments } };
  } catch (e) {
    return toError(e);
  }
}

export async function progressHistoryAction(projectId: string, activityId: string) {
  try {
    return {
      ok: true,
      data: await loadProgressHistory(await requireActor(), projectId, activityId),
    } as TrackingActionResult<Awaited<ReturnType<typeof loadProgressHistory>>>;
  } catch (e) {
    return toError(e);
  }
}

export async function assignActivityAction(
  projectId: string,
  activityId: string,
  userId: string | null
): Promise<TrackingActionResult> {
  try {
    await assignActivity(await requireActor(), projectId, activityId, userId);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

export async function confirmReplanAction(
  projectId: string,
  hash: string
): Promise<TrackingActionResult> {
  try {
    await confirmReplan(await requireActor(), projectId, hash);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

export async function proposeChangeAction(
  projectId: string,
  change: unknown
): Promise<TrackingActionResult<RescheduleView>> {
  try {
    return { ok: true, data: await proposeScheduleChange(await requireActor(), projectId, change) };
  } catch (e) {
    return toError(e);
  }
}

export async function applyChangeAction(
  projectId: string,
  change: unknown,
  hash: string
): Promise<TrackingActionResult> {
  try {
    await applyScheduleChange(await requireActor(), projectId, change, hash);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

export async function compareBaselinesAction(
  projectId: string,
  from: number,
  to: number
): Promise<TrackingActionResult<BaselineDelta[]>> {
  try {
    return {
      ok: true,
      data: await compareBaselineVersions(await requireActor(), projectId, from, to),
    };
  } catch (e) {
    return toError(e);
  }
}
