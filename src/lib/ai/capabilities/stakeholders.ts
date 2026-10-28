import "server-only";
import { runCapability, type AINotice } from "../orchestrator";
import { STAKEHOLDERS_PROMPT_VERSION, STAKEHOLDERS_SYSTEM } from "../prompts/stakeholders";
import { registerMockFixture } from "../providers/mock";
import { suggestStakeholdersSchema, type SuggestStakeholdersOutput } from "../schema/stakeholders";
import {
  scaleFromLabel,
  stakeholdersFromAI,
  templateStakeholders,
  typeKeyFromLabel,
  type LibraryRole,
  type MappedSuggestions,
} from "@/lib/stakeholders/suggest";
import { DEFAULT_THRESHOLD, quadrantFor } from "@/lib/stakeholders/model";
import type { ProjectContext } from "./context";
import type { CallMeta } from "./wizard";

export interface StakeholderSuggestionResult extends MappedSuggestions {
  source: "ai" | "template";
  notice?: AINotice;
  provider?: string;
}

function libraryOf(ctx: ProjectContext): LibraryRole[] {
  return ctx.stakeholderLibrary ?? [];
}

function fallbackFor(ctx: ProjectContext): MappedSuggestions {
  return {
    rows: templateStakeholders({
      type: typeKeyFromLabel(ctx.type, ctx.customType),
      scale: scaleFromLabel(ctx.scale),
      library: libraryOf(ctx),
    }),
    notes: [],
  };
}

/**
 * Suggests stakeholders for the project: the org's library first, then
 * private-sector defaults. Goes through `runCapability` like every capability
 * (retries, provider fallback, template fallback, usage log). The returned rows
 * are drafts: power and interest are the model's, the quadrant is NOT (it is
 * derived from them with the org threshold wherever it is stored or shown).
 */
export async function suggestStakeholders(
  ctx: ProjectContext,
  meta: CallMeta
): Promise<StakeholderSuggestionResult> {
  const threshold = ctx.highThreshold ?? DEFAULT_THRESHOLD;
  const r = await runCapability<SuggestStakeholdersOutput, MappedSuggestions>({
    ...meta,
    capability: "SUGGEST_STAKEHOLDERS",
    promptVersion: STAKEHOLDERS_PROMPT_VERSION,
    system: STAKEHOLDERS_SYSTEM,
    messages: [{ role: "user", content: JSON.stringify({ project: ctx }, null, 1) }],
    schema: suggestStakeholdersSchema,
    schemaName: "stakeholders",
    // Convert and de-duplicate. Too few distinct stakeholders is an invalid answer and is re-prompted.
    finalize: (out) => {
      const mapped = stakeholdersFromAI(out, libraryOf(ctx), threshold);
      if (mapped.rows.length < 3)
        throw new Error("Return at least 3 different stakeholders (each role only once).");
      return mapped;
    },
    template: () => fallbackFor(ctx),
  });
  return r.source === "ai"
    ? { ...r.data, source: "ai", provider: r.providerId }
    : { ...r.data, source: "template", notice: r.notice };
}

/** Mock provider fixture: the template list in the model's wire format (schema-valid, no API key). */
registerMockFixture("SUGGEST_STAKEHOLDERS", (): SuggestStakeholdersOutput => {
  const rows = templateStakeholders({ type: "CUSTOM", scale: "MEDIUM", library: [] });
  return {
    stakeholders: rows.map((r) => ({
      name: r.name,
      roleTitle: r.roleTitle,
      libraryRole: null,
      isExternal: r.isExternal,
      power: r.power,
      interest: r.interest,
      attitude: r.attitude,
      concerns: r.concerns,
      engagementStrategy: r.engagementStrategy,
      suggestedQuadrant: quadrantFor(r.power, r.interest, DEFAULT_THRESHOLD),
    })),
  };
});
