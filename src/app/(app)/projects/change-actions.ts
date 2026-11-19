"use server";

import { requireActor } from "@/lib/auth/session";
import { answerForReader } from "@/server/reader-language";
import { ForbiddenError } from "@/lib/auth/permissions";
import type { ChangeImpact } from "@/lib/change/impact";
import type { Readiness } from "@/lib/baseline/readiness";
import { BaselineBlockedError, BaselineError } from "@/server/baseline";
import { TeamError } from "@/server/team";
import {
  ChangeError,
  addSponsorAsViewer,
  ChangeNeedsRefreshError,
  approveChangeRequest,
  previewChange,
  raiseChangeRequest,
  refreshChangeRequest,
  rejectChangeRequest,
  withdrawChangeRequest,
} from "@/server/change-control";

/** What every action here returns: data, or a message that is safe to show to the user. */
export interface ChangeActionResult<T = never> {
  ok: boolean;
  error?: string;
  data?: T;
  /** Set when approval was refused: the full list of what to fix. */
  readiness?: Pick<Readiness, "blockers" | "missedFinish" | "needsAcknowledgement">;
  /** Set when the request is out of date and its raiser must refresh it. */
  needsRefresh?: boolean;
}

function plainError(e: unknown): ChangeActionResult<never> {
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
  if (e instanceof ChangeNeedsRefreshError)
    return { ok: false, error: e.message, needsRefresh: true };
  if (e instanceof ChangeError || e instanceof BaselineError || e instanceof TeamError)
    return { ok: false, error: e.message };
  // Never leak internals (stack, SQL) to the browser.
  console.error("change action failed:", e);
  return { ok: false, error: "Something went wrong. Please try again." };
}

/** The same answer, said in the reader's language (the services write English; see `reader-language.ts`). */
const toError = async (e: unknown) => answerForReader(plainError(e));

export async function previewChangeAction(
  projectId: string,
  operations: unknown
): Promise<ChangeActionResult<ChangeImpact>> {
  try {
    const r = await previewChange(await requireActor(), projectId, operations);
    return { ok: true, data: r.impact };
  } catch (e) {
    return toError(e);
  }
}

export async function raiseChangeAction(
  projectId: string,
  input: { title: string; reason: string; operations: unknown }
): Promise<ChangeActionResult<{ number: number }>> {
  try {
    const r = await raiseChangeRequest(await requireActor(), projectId, input);
    return { ok: true, data: { number: r.number } };
  } catch (e) {
    return toError(e);
  }
}

export async function approveChangeAction(
  projectId: string,
  requestId: string,
  input: {
    impactHash: string;
    comment?: string;
    selfApprovalReason?: string;
    acknowledgementReason?: string;
  }
): Promise<ChangeActionResult<{ version: number }>> {
  try {
    const r = await approveChangeRequest(await requireActor(), projectId, requestId, input);
    return { ok: true, data: { version: r.version } };
  } catch (e) {
    return toError(e);
  }
}

export async function rejectChangeAction(
  projectId: string,
  requestId: string,
  comment: string
): Promise<ChangeActionResult> {
  try {
    await rejectChangeRequest(await requireActor(), projectId, requestId, { comment });
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

export async function withdrawChangeAction(
  projectId: string,
  requestId: string
): Promise<ChangeActionResult> {
  try {
    await withdrawChangeRequest(await requireActor(), projectId, requestId);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

export async function refreshChangeAction(
  projectId: string,
  requestId: string
): Promise<ChangeActionResult> {
  try {
    await refreshChangeRequest(await requireActor(), projectId, requestId);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

/** Adds the user(s) linked to the Project Sponsor stakeholder to the project as Viewers. */
export async function addSponsorAsViewerAction(
  projectId: string
): Promise<ChangeActionResult<{ added: string[] }>> {
  try {
    return { ok: true, data: await addSponsorAsViewer(await requireActor(), projectId) };
  } catch (e) {
    return toError(e);
  }
}
