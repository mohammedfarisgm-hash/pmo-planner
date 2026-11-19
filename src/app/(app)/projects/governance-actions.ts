"use server";

import { requireActor } from "@/lib/auth/session";
import { answerForReader } from "@/server/reader-language";
import { ForbiddenError } from "@/lib/auth/permissions";
import {
  GovernanceError,
  saveComms,
  saveRaci,
  saveRisks,
  type MeetingSeries,
} from "@/server/governance";
import type { RaciCell, RaciViolation } from "@/lib/raci/model";
import type { RiskRow } from "@/lib/risks/model";
import type { CommRowInput } from "@/lib/comms/model";

export interface GovResult<T = never> {
  ok: boolean;
  error?: string;
  data?: T;
}

function plainError(e: unknown): GovResult {
  if (e instanceof ForbiddenError)
    return { ok: false, error: "You do not have permission to change this project." };
  if (e instanceof GovernanceError) return { ok: false, error: e.message };
  if (e instanceof Error && e.name === "ZodError") {
    const issues = (e as unknown as { issues: { message: string }[] }).issues;
    return { ok: false, error: issues[0]?.message ?? "Invalid input" };
  }
  // Never leak internals (stack, SQL) to the browser.
  console.error("governance action failed:", e);
  return { ok: false, error: "Something went wrong. Please try again." };
}

/** The same answer, said in the reader's language (the services write English; see `reader-language.ts`). */
const toError = async (e: unknown) => answerForReader(plainError(e));

export async function saveRaciAction(
  projectId: string,
  cells: unknown
): Promise<GovResult<{ cells: RaciCell[]; violations: RaciViolation[] }>> {
  try {
    const actor = await requireActor();
    const r = await saveRaci(actor, projectId, cells);
    return { ok: true, data: { cells: r.cells, violations: r.violations } };
  } catch (e) {
    return toError(e);
  }
}

export async function saveRisksAction(
  projectId: string,
  rows: unknown
): Promise<GovResult<{ rows: RiskRow[] }>> {
  try {
    const actor = await requireActor();
    return { ok: true, data: { rows: (await saveRisks(actor, projectId, rows)).rows } };
  } catch (e) {
    return toError(e);
  }
}

export async function saveCommsAction(
  projectId: string,
  rows: unknown
): Promise<GovResult<{ rows: CommRowInput[]; meetings: MeetingSeries[] }>> {
  try {
    const actor = await requireActor();
    const r = await saveComms(actor, projectId, rows);
    return { ok: true, data: { rows: r.rows, meetings: r.meetings } };
  } catch (e) {
    return toError(e);
  }
}
