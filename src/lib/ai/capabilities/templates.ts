import "server-only";
import { runCapability, type AINotice } from "../orchestrator";
import { TAILOR_PROMPT_VERSION, TAILOR_SYSTEM } from "../prompts/templates";
import { registerMockFixture } from "../providers/mock";
import { tailorTemplateSchema, type TailorTemplateOutput } from "../schema/templates";
import type { ProjectContext } from "./context";
import type { CallMeta } from "./wizard";
import { applyTailoring, tailorBrief, type TailorReport } from "@/lib/templates/tailor";
import type { TemplateContent } from "@/lib/templates/schema";

/**
 * tailorTemplate: "Start from template" with optional AI adaptation. The model is shown the template under short keys and
 * answers with CHANGES only (rename, durations, remove, add); `applyTailoring` applies them under rules the model cannot
 * break (standard items, gates and event placement are untouchable; there is no field for a date or a person). With no
 * provider, or when every provider fails, the template is used as it is. A misconfigured AI setting is NOT turned into
 * "use the template as it is": `runCapability` lets `AIConfigError` through, and so does this.
 */
export interface TailorResult {
  content: TemplateContent;
  notes: string[];
  source: "ai" | "template";
  counts: TailorReport["counts"];
  notice?: AINotice;
  provider?: string;
}

const json = (v: unknown) => JSON.stringify(v, null, 1);

export async function tailorTemplate(
  ctx: ProjectContext,
  content: TemplateContent,
  meta: CallMeta
): Promise<TailorResult> {
  const message = json({
    project: {
      name: ctx.name,
      description: ctx.description,
      type: ctx.type,
      scale: ctx.scale,
      department: ctx.department,
      teamSize: ctx.teamSize,
      constraints: ctx.constraints,
      knownDeliverables: ctx.knownDeliverables,
      clarifications: ctx.clarifications,
    },
    template: tailorBrief(content),
  });
  const r = await runCapability<TailorTemplateOutput, TailorReport>({
    ...meta,
    capability: "TAILOR_TEMPLATE",
    promptVersion: TAILOR_PROMPT_VERSION,
    system: TAILOR_SYSTEM,
    messages: [{ role: "user", content: message }],
    schema: tailorTemplateSchema,
    schemaName: "tailor_template",
    // A change that breaks the template is refused like an invalid answer: the model is told and asked again.
    finalize: (out) => applyTailoring(content, out),
    template: () => ({
      content,
      notes: [],
      counts: { renamed: 0, retimed: 0, removed: 0, added: 0, ignored: 0 },
    }),
  });
  return r.source === "ai"
    ? {
        content: r.data.content,
        notes: r.data.notes,
        counts: r.data.counts,
        source: "ai",
        provider: r.providerId,
      }
    : {
        content: r.data.content,
        notes: [],
        counts: r.data.counts,
        source: "template",
        notice: r.notice,
      };
}

// Mock provider: schema-valid output with no API key. It adds one activity to the second workstream, so the whole pipeline
// (schema, keys, repair, strict template validation) runs in development and in tests.
registerMockFixture("TAILOR_TEMPLATE", (): TailorTemplateOutput => ({
  rename: [],
  durations: [],
  remove: [],
  add: [
    {
      key: "mock1",
      workstream: "w2",
      name: "Review the plan with the team",
      description: "",
      deliverable: "Reviewed plan",
      durationO: 1,
      durationM: 1,
      durationP: 2,
      ownerRole: "Project Manager",
      after: [],
    },
  ],
  notes: "Mock provider: added one review activity.",
}));
