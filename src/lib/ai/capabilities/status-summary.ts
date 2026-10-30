import "server-only";
import { runCapability, type AINotice } from "../orchestrator";
import { STATUS_SUMMARY_PROMPT_VERSION, STATUS_SUMMARY_SYSTEM } from "../prompts/status-summary";
import { registerMockFixture } from "../providers/mock";
import { statusSummarySchema, type StatusSummaryOutput } from "../schema/status-summary";
import {
  applyDecisionPhrasing,
  templateStatusText,
  unsupportedNumbers,
  type DeckDecision,
  type DeckText,
  type DecisionPhrasing,
  type StatusFacts,
} from "@/lib/exports/status-facts";
import { stripControl } from "@/lib/exports/sanitize";
import type { CallMeta } from "./wizard";

/**
 * The status deck's executive summary. It goes through `runCapability` like every capability (retries, provider
 * fallback, usage log) and has a no-AI fallback, `templateStatusText`, which only restates the facts.
 *
 * What a model writes is treated as untrusted:
 *  - any number or date in it that is not in the facts is rejected and re-prompted (then the template is used);
 *  - it can only REPHRASE the decision facts. The decisions slide is built from the facts
 *    (`applyDecisionPhrasing`): a phrasing replaces a fact's sentence only when it keeps its reference and every
 *    number in it. It cannot add, drop or reorder decisions.
 */

export interface StatusSummaryResult {
  text: DeckText;
  decisions: DeckDecision[];
  source: "ai" | "template";
  notice?: AINotice;
  provider?: string;
}

interface Finalized {
  text: DeckText;
  phrasings: DecisionPhrasing[];
}

const clean = (s: string) => stripControl(s).trim();

/** True when a summary carries the Mock provider's placeholder wording (it must never reach an export). */
export function hasMockText(text: DeckText): boolean {
  return [text.headline, text.summary, ...text.highlights, ...text.nextSteps].some((t) =>
    /mock/i.test(t)
  );
}

/**
 * Checks and cleans a schema-valid model answer. Throws (so the model is asked again) when it states a number
 * or date that is not in the facts.
 */
export function finalizeStatusSummary(facts: StatusFacts, out: StatusSummaryOutput): Finalized {
  const texts = [
    out.headline,
    out.executiveSummary,
    ...out.highlights,
    ...out.nextSteps,
    ...out.decisionPhrasings.map((p) => p.text),
  ];
  const invented = [...new Set(texts.flatMap((t) => unsupportedNumbers(t, facts)))];
  if (invented.length)
    throw new Error(
      `These figures are not in the facts: ${invented.slice(0, 6).join(", ")}. Use only numbers and dates that appear in the facts, copied exactly.`
    );
  return {
    text: {
      headline: clean(out.headline),
      summary: clean(out.executiveSummary),
      highlights: out.highlights.map(clean),
      nextSteps: out.nextSteps.map(clean),
    },
    phrasings: out.decisionPhrasings,
  };
}

export async function statusSummary(
  facts: StatusFacts,
  meta: CallMeta
): Promise<StatusSummaryResult> {
  const r = await runCapability<StatusSummaryOutput, Finalized>({
    ...meta,
    capability: "STATUS_SUMMARY",
    promptVersion: STATUS_SUMMARY_PROMPT_VERSION,
    system: STATUS_SUMMARY_SYSTEM,
    messages: [{ role: "user", content: JSON.stringify({ facts }, null, 1) }],
    schema: statusSummarySchema,
    schemaName: "status_summary",
    finalize: (out) => finalizeStatusSummary(facts, out),
    template: () => ({ text: templateStatusText(facts), phrasings: [] }),
  });
  // The Mock provider's text is for development only: an export never carries it. Use the deterministic text instead.
  if (r.source === "ai" && (r.providerId === "MOCK" || hasMockText(r.data.text))) {
    return {
      text: templateStatusText(facts),
      decisions: applyDecisionPhrasing(facts, []),
      source: "template",
    };
  }
  const decisions = applyDecisionPhrasing(facts, r.data.phrasings);
  return r.source === "ai"
    ? { text: r.data.text, decisions, source: "ai", provider: r.providerId }
    : { text: r.data.text, decisions, source: "template", notice: r.notice };
}

/** Mock provider fixture: a schema-valid answer without an API key. It restates no figures. */
registerMockFixture("STATUS_SUMMARY", (): StatusSummaryOutput => ({
  headline: "Mock status summary for this project",
  executiveSummary:
    "This is a mock executive summary shown when the mock provider is used in development.",
  highlights: ["Mock highlight one.", "Mock highlight two."],
  nextSteps: ["Mock next step one.", "Mock next step two."],
  decisionPhrasings: [],
}));
