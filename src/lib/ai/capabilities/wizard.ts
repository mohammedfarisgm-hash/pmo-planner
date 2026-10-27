import "server-only";
import { runCapability, type AINotice } from "../orchestrator";
import type { ProviderId } from "../types";
import { CLARIFYING_PROMPT_VERSION, CLARIFYING_SYSTEM } from "../prompts/clarifying";
import {
  SECTION_PROMPT_VERSION,
  SECTION_SYSTEM,
  WBS_PROMPT_VERSION,
  WBS_SYSTEM,
} from "../prompts/wbs";
import {
  clarifyingQuestionsSchema,
  generateWbsSchema,
  sectionActivitiesSchema,
  type ClarifyingQuestionsOutput,
  type GenerateWbsOutput,
  type SectionActivitiesOutput,
} from "../schema/wizard";
import { planFromAI, mergeSectionActivities, type ConvertReport } from "@/lib/plan/from-ai";
import { fallbackQuestions } from "@/lib/plan/questions";
import { PROJECT_TYPE_LABELS, PROJECT_TYPES } from "@/lib/plan/project-types";
import { templatePlan } from "@/lib/plan/templates";
import { hasErrors, validatePlan } from "@/lib/plan/ops";
import { STANDARD_KEYS } from "@/lib/plan/standard";
import type { Plan } from "@/lib/plan/types";
import { planForPrompt, type ProjectContext } from "./context";
import { registerWizardFixtures } from "./fixtures";

registerWizardFixtures();

export interface CallMeta {
  organizationId: string;
  userId: string;
  projectId: string;
  override?: { providerId: ProviderId; model?: string } | null;
  signal?: AbortSignal;
  onProgress?: (m: string) => void;
}

const json = (v: unknown) => JSON.stringify(v, null, 1);

export interface QuestionsResult {
  questions: ClarifyingQuestionsOutput["questions"];
  source: "ai" | "template";
  notice?: AINotice;
  provider?: string;
}

export async function clarifyingQuestions(
  ctx: ProjectContext,
  meta: CallMeta
): Promise<QuestionsResult> {
  const r = await runCapability({
    ...meta,
    capability: "CLARIFYING_QUESTIONS",
    promptVersion: CLARIFYING_PROMPT_VERSION,
    system: CLARIFYING_SYSTEM,
    messages: [{ role: "user", content: json({ project: ctx }) }],
    schema: clarifyingQuestionsSchema,
    schemaName: "clarifying_questions",
    template: () => ({ questions: fallbackQuestions(ctx.type, ctx.customType) }),
  });
  return r.source === "ai"
    ? { questions: r.data.questions, source: "ai", provider: r.providerId }
    : { questions: r.data.questions, source: "template", notice: r.notice };
}

export interface WbsResult {
  plan: Plan;
  source: "ai" | "template";
  notice?: AINotice;
  repairs: string[];
  provider?: string;
}

/** Checks AI structure beyond the Zod shape; a failure here counts as an invalid answer. */
function finalizeAI(report: ConvertReport, plan: Plan): { plan: Plan; repairs: string[] } {
  const issues = validatePlan(plan, STANDARD_KEYS).filter((i) => i.severity === "error");
  if (hasErrors(issues)) {
    throw new Error(
      `Generated plan failed validation: ${issues
        .slice(0, 3)
        .map((i) => i.message)
        .join("; ")}`
    );
  }
  return { plan, repairs: report.repairs };
}

export async function generateWBS(ctx: ProjectContext, meta: CallMeta): Promise<WbsResult> {
  let lastReport: ConvertReport = { repairs: [] };
  const r = await runCapability<GenerateWbsOutput, Plan>({
    ...meta,
    capability: "GENERATE_WBS",
    promptVersion: WBS_PROMPT_VERSION,
    system: WBS_SYSTEM,
    messages: [{ role: "user", content: json({ project: ctx }) }],
    schema: generateWbsSchema,
    schemaName: "wbs",
    // Conversion + repair + domain validation. Throwing here re-prompts the model with the message.
    finalize: (out) => {
      const { plan, report } = planFromAI(out);
      lastReport = report;
      return finalizeAI(report, plan).plan;
    },
    template: () => templatePlan(ctx.customType ? "CUSTOM" : typeKey(ctx)),
  });
  if (r.source === "ai")
    return { plan: r.data, source: "ai", repairs: lastReport.repairs, provider: r.providerId };
  return { plan: r.data, source: "template", notice: r.notice, repairs: [] };
}

/** `ctx.type` is a display label; map it back to the template key. */
function typeKey(ctx: ProjectContext): string {
  return PROJECT_TYPES.find((k) => PROJECT_TYPE_LABELS[k] === ctx.type) ?? "CUSTOM";
}

export interface SectionRequest {
  mode: "regenerate_workstream" | "add_activities";
  workstreamId: string;
  /** Free-text instruction, e.g. "add activities for the VIP reception". */
  request: string;
}

export interface SectionResult {
  plan: Plan;
  source: "ai" | "template";
  notice?: AINotice;
  repairs: string[];
  addedIds: string[];
}

/**
 * "Regenerate this stream" and "Ask AI to add activities for X". Standard PMBOK
 * items are never touched: they are excluded from regeneration and kept.
 */
export async function regenerateSection(
  ctx: ProjectContext,
  plan: Plan,
  req: SectionRequest,
  meta: CallMeta
): Promise<SectionResult> {
  const ws = plan.workstreams.find((w) => w.id === req.workstreamId);
  if (!ws) throw new Error("Workstream not found");
  const kept =
    req.mode === "regenerate_workstream"
      ? plan.activities.filter((a) => a.workstreamId !== ws.id || a.standardKey)
      : plan.activities;
  const base: Plan = {
    workstreams: plan.workstreams,
    activities: kept.map((a) => ({
      ...a,
      dependencies: a.dependencies.filter((d) => kept.some((k) => k.id === d.predecessorId)),
    })),
  };
  const { plan: promptPlan, keyToId } = planForPrompt(base);
  let report: ConvertReport = { repairs: [] };
  let addedIds: string[] = [];
  const r = await runCapability<SectionActivitiesOutput, Plan>({
    ...meta,
    capability: "REGENERATE_SECTION",
    promptVersion: SECTION_PROMPT_VERSION,
    system: SECTION_SYSTEM,
    messages: [
      {
        role: "user",
        content: json({
          project: ctx,
          existingPlan: promptPlan,
          target: { workstream: ws.name, mode: req.mode },
          request:
            req.request.trim() ||
            (req.mode === "regenerate_workstream"
              ? `Regenerate the "${ws.name}" workstream with better, more specific activities.`
              : `Add missing activities to "${ws.name}".`),
        }),
      },
    ],
    schema: sectionActivitiesSchema,
    schemaName: "section_activities",
    finalize: (out) => {
      const merged = mergeSectionActivities(base, out.activities, ws.id, keyToId);
      report = merged.report;
      addedIds = merged.addedIds;
      const issues = validatePlan(merged.plan).filter((i) => i.severity === "error");
      if (hasErrors(issues))
        throw new Error(
          `Section failed validation: ${issues
            .slice(0, 3)
            .map((i) => i.message)
            .join("; ")}`
        );
      return merged.plan;
    },
    // No-AI fallback: leave the plan exactly as the user had it.
    template: () => plan,
  });
  if (r.source === "ai") return { plan: r.data, source: "ai", repairs: report.repairs, addedIds };
  return { plan, source: "template", notice: r.notice, repairs: [], addedIds: [] };
}
