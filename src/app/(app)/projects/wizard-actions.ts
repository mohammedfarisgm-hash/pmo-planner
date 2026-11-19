"use server";

import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { answerForReader } from "@/server/reader-language";
import { ForbiddenError } from "@/lib/auth/permissions";
import { TemplateFormatError } from "@/lib/templates/schema";
import { TemplateError, getTemplate, type TemplateDetail } from "@/server/templates";
import { createProjectFromTemplate } from "@/server/template-apply";
import { AIConfigError, RateLimitError } from "@/lib/ai/errors";
import type { Plan } from "@/lib/plan/types";
import type { StakeholderRow } from "@/lib/stakeholders/model";
import {
  addMissingOwnerRoles,
  saveStakeholders,
  StakeholderValidationError,
} from "@/server/stakeholders";
import {
  cleanUpPlanStandardItems,
  createProjectFromIntake,
  generateQuestions,
  intakeSchema,
  PlanValidationError,
  saveAnswers,
  saveIntake,
  savePlan,
  setWizardStep,
  WIZARD_STEPS,
  type IntakeInput,
} from "@/server/wizard";

export interface ActionResult<T = never> {
  ok: boolean;
  error?: string;
  /** Validation issues for the WBS editor (errors only). */
  issues?: { code: string; message: string }[];
  data?: T;
}

function plainError(e: unknown): ActionResult<never> {
  if (e instanceof ForbiddenError)
    return {
      ok: false,
      error: e.message === "Forbidden" ? "You do not have permission to do that." : e.message,
    };
  if (e instanceof RateLimitError) return { ok: false, error: e.message };
  // A misconfigured AI setting is reported as it is (it has no secret in it), never as a generic failure.
  if (e instanceof AIConfigError) {
    console.error("AI configuration refused:", e.message);
    return { ok: false, error: e.message };
  }
  if (e instanceof StakeholderValidationError) return { ok: false, error: e.message };
  if (e instanceof TemplateError || e instanceof TemplateFormatError)
    return { ok: false, error: e.message };
  if (e instanceof PlanValidationError)
    return {
      ok: false,
      error: "The plan has problems that must be fixed first.",
      issues: e.issues,
    };
  if (e instanceof Error && e.name === "ZodError") {
    const issues = (e as unknown as { issues: { path: (string | number)[]; message: string }[] })
      .issues;
    return { ok: false, error: issues[0]?.message ?? "Invalid input" };
  }
  // Never leak internals (stack, SQL, provider text) to the browser.
  console.error("wizard action failed:", e);
  return { ok: false, error: "Something went wrong. Please try again." };
}

/** The same answer, said in the reader's language (the services write English; see `reader-language.ts`). */
const toError = async (e: unknown) => answerForReader(plainError(e));

/**
 * Creates the project from Step 1. With `template`, the project is filled from that template (see `template-apply.ts`) and
 * the person goes straight to Step 3; `tailor` asks the AI to adapt the template to the description. A failure removes the
 * half-made project. A misconfigured AI setting is reported as it is (`toError`).
 */
export async function createProjectAction(
  input: IntakeInput,
  template?: { ref: string; tailor: boolean } | null
): Promise<ActionResult<{ projectId: string; step: number; notes?: string[] }>> {
  try {
    const actor = await requireActor();
    const parsed = intakeSchema.safeParse(input);
    if (!parsed.success)
      return answerForReader({
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid input",
      });
    if (template?.ref) {
      const { project, applied } = await createProjectFromTemplate(
        actor,
        parsed.data,
        String(template.ref),
        { tailor: !!template.tailor }
      );
      return {
        ok: true,
        data: { projectId: project.id, step: 3, notes: applied.tailored?.notes },
      };
    }
    const p = await createProjectFromIntake(actor, parsed.data);
    return { ok: true, data: { projectId: p.id, step: 2 } };
  } catch (e) {
    return toError(e);
  }
}

/** The preview of a template for the picker on Step 1: its structure, never a person or a date. */
export async function previewTemplateAction(ref: string): Promise<ActionResult<TemplateDetail>> {
  try {
    const actor = await requireActor();
    return { ok: true, data: await getTemplate(actor, String(ref)) };
  } catch (e) {
    return toError(e);
  }
}

/** Autosave for Step 1 (partial fields). */
export async function saveIntakeAction(
  projectId: string,
  input: Partial<IntakeInput>
): Promise<ActionResult> {
  try {
    const actor = await requireActor();
    await saveIntake(actor, projectId, input);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

export async function goToStepAction(projectId: string, step: number): Promise<ActionResult> {
  try {
    const actor = await requireActor();
    await setWizardStep(actor, projectId, step);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

export async function generateQuestionsAction(
  projectId: string
): Promise<ActionResult<{ source: string; notice: string | null }>> {
  try {
    const actor = await requireActor();
    const r = await generateQuestions(actor, projectId);
    return { ok: true, data: { source: r.source, notice: r.notice?.message ?? null } };
  } catch (e) {
    return toError(e);
  }
}

export async function saveAnswersAction(
  projectId: string,
  answers: { id: string; answer: string | null; skipped: boolean }[]
): Promise<ActionResult> {
  try {
    const actor = await requireActor();
    await saveAnswers(actor, projectId, answers);
    return { ok: true };
  } catch (e) {
    return toError(e);
  }
}

/** Autosave for the WBS editor. Returns the saved plan so temporary ids can be swapped for real ones. */
export async function savePlanAction(
  projectId: string,
  plan: Plan
): Promise<ActionResult<{ plan: Plan }>> {
  try {
    const actor = await requireActor();
    return { ok: true, data: { plan: await savePlan(actor, projectId, plan) } };
  } catch (e) {
    return toError(e);
  }
}

/** Step 3: merges duplicate standard items and gates, and removes the separate management workstream. */
export async function cleanUpStandardItemsAction(projectId: string): Promise<
  ActionResult<{
    changed: boolean;
    plan: Plan;
    merged: string[];
    moved: string[];
    removedWorkstreams: string[];
  }>
> {
  try {
    const actor = await requireActor();
    return { ok: true, data: await cleanUpPlanStandardItems(actor, projectId) };
  } catch (e) {
    return toError(e);
  }
}

/** Autosave for the stakeholder register. Returns the saved rows (real ids, derived quadrants). */
export async function saveStakeholdersAction(
  projectId: string,
  rows: unknown
): Promise<ActionResult<{ rows: StakeholderRow[] }>> {
  try {
    const actor = await requireActor();
    return { ok: true, data: { rows: await saveStakeholders(actor, projectId, rows) } };
  } catch (e) {
    return toError(e);
  }
}

/** Step 4: adds the plan's owner roles that are not in the register yet. */
export async function addMissingOwnerRolesAction(
  projectId: string
): Promise<ActionResult<{ added: string[] }>> {
  try {
    const actor = await requireActor();
    return { ok: true, data: await addMissingOwnerRoles(actor, projectId) };
  } catch (e) {
    return toError(e);
  }
}

export async function startWizardRedirect(projectId: string, step: number) {
  redirect(`/projects/${projectId}/wizard/${Math.min(Math.max(step, 1), WIZARD_STEPS)}`);
}
