"use server";

import { requireActor } from "@/lib/auth/session";
import { answerForReader } from "@/server/reader-language";
import { ForbiddenError } from "@/lib/auth/permissions";
import {
  CalendarError,
  ScheduleError,
  type SafeStartInfo,
  type ScheduleView,
} from "@/lib/scheduler";
import {
  TimelineValidationError,
  addProjectBlackout,
  applyFeasibilityOption,
  commitSchedule,
  computeScheduleView,
  loadLatestSafeStart,
  removeProjectBlackout,
  saveTimeline,
  setGateApprover,
} from "@/server/schedule";
import { repairRaciAfterEventChange } from "@/server/governance";

/** What every action here returns: either data, or a message that is safe to show to the user. */
export interface ScheduleActionResult<T = never> {
  ok: boolean;
  error?: string;
  data?: T;
}

function plainError(e: unknown): ScheduleActionResult<never> {
  if (e instanceof ForbiddenError)
    return {
      ok: false,
      error: e.message === "Forbidden" ? "You do not have permission to do that." : e.message,
    };
  if (
    e instanceof TimelineValidationError ||
    e instanceof ScheduleError ||
    e instanceof CalendarError
  )
    return { ok: false, error: e.message };
  // Never leak internals (stack, SQL) to the browser.
  console.error("schedule action failed:", e);
  return { ok: false, error: "Something went wrong. Please try again." };
}

/** The same answer, said in the reader's language (the services write English; see `reader-language.ts`). */
const toError = async (e: unknown) => answerForReader(plainError(e));

export async function saveTimelineAction(
  projectId: string,
  input: unknown
): Promise<ScheduleActionResult> {
  try {
    const actor = await requireActor();
    await saveTimeline(actor, projectId, input);
    // A longer event adds Execute Day activities: when the RACI already exists (a plan from a template), they get theirs.
    await repairRaciAfterEventChange(actor, projectId);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

export async function addBlackoutAction(
  projectId: string,
  date: string,
  name: string
): Promise<ScheduleActionResult> {
  try {
    await addProjectBlackout(await requireActor(), projectId, { date, name });
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

export async function removeBlackoutAction(
  projectId: string,
  holidayId: string
): Promise<ScheduleActionResult> {
  try {
    await removeProjectBlackout(await requireActor(), projectId, holidayId);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

/** Re-computes the schedule (nothing is saved). */
export async function refreshScheduleAction(
  projectId: string
): Promise<ScheduleActionResult<{ view: ScheduleView }>> {
  try {
    return { ok: true, data: { view: await computeScheduleView(await requireActor(), projectId) } };
  } catch (e) {
    return toError(e);
  }
}

/** Saves the schedule on the activities and returns the view, with what changed since the last save. */
export async function saveScheduleAction(
  projectId: string
): Promise<ScheduleActionResult<{ view: ScheduleView }>> {
  try {
    return { ok: true, data: { view: await commitSchedule(await requireActor(), projectId) } };
  } catch (e) {
    return toError(e);
  }
}

export async function applyOptionAction(
  projectId: string,
  optionId: string,
  changeKeys?: string[]
): Promise<ScheduleActionResult<{ view: ScheduleView }>> {
  try {
    const view = await applyFeasibilityOption(
      await requireActor(),
      projectId,
      optionId,
      changeKeys
    );
    return { ok: true, data: { view } };
  } catch (e) {
    return toError(e);
  }
}

export async function setGateApproverAction(
  projectId: string,
  gateId: string,
  stakeholderId: string | null
): Promise<ScheduleActionResult<{ view: ScheduleView }>> {
  try {
    const actor = await requireActor();
    await setGateApprover(actor, projectId, gateId, stakeholderId);
    return { ok: true, data: { view: await computeScheduleView(actor, projectId) } };
  } catch (e) {
    return toError(e);
  }
}

/** The latest day work can start and still be ready in time. Needs the timeline and the plan to be complete. */
export async function latestSafeStartAction(
  projectId: string
): Promise<ScheduleActionResult<SafeStartInfo>> {
  try {
    const r = await loadLatestSafeStart(await requireActor(), projectId);
    return r.ok ? { ok: true, data: r.value } : { ok: false, error: r.reason };
  } catch (e) {
    return toError(e);
  }
}
