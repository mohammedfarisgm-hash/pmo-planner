import { describe, expect, it } from "vitest";
import { z } from "zod";
import { envTargets } from "@/lib/ai/config";
import { createProvider, PROVIDER_LABELS } from "@/lib/ai/providers";
import { PROVIDER_IDS, type ProviderId } from "@/lib/ai/types";
import { withTransientRetry } from "@/lib/ai/retry";
import { clarifyingQuestionsSchema, generateWbsSchema } from "@/lib/ai/schema/wizard";
import { CLARIFYING_SYSTEM } from "@/lib/ai/prompts/clarifying";
import { WBS_SYSTEM } from "@/lib/ai/prompts/wbs";
import { planFromAI } from "@/lib/plan/from-ai";
import { hasErrors, validatePlan } from "@/lib/plan/ops";
import { STANDARD_KEYS } from "@/lib/plan/standard";
import { suggestStakeholdersSchema } from "@/lib/ai/schema/stakeholders";
import { STAKEHOLDERS_SYSTEM } from "@/lib/ai/prompts/stakeholders";
import { stakeholdersFromAI } from "@/lib/stakeholders/suggest";
import { stakeholderListSchema } from "@/lib/stakeholders/model";

/**
 * Minimal live smoke tests against REAL providers. Run with `npm run test:live`.
 * Never part of `npm run ci`. A provider is exercised only when it is fully
 * configured through env vars (key + model, see .env.example); every other
 * provider is reported as skipped. Models always come from env, never from code.
 * Full per-provider coverage is planned for Phase 10.
 *
 * The last two tests per provider send the REAL capability schemas and prompts
 * (clarifying questions, WBS) and push the answer through the same conversion
 * and validation the wizard uses. A provider that rejects or garbles those
 * therefore fails here, even though the tiny smoke call above passes.
 * Transient 429/503 responses are waited out (free-tier keys are throttled hard).
 */
const configured = new Map(envTargets().map((t) => [t.target.providerId, t]));

// Generous backoff: live keys are often on low quotas.
const LIVE_RETRY = { maxRetries: 8, baseDelayMs: 5_000, maxDelayMs: 90_000 };

const projectContext = {
  name: "Company Conference",
  description: "a 2-day company conference for 300 employees",
  type: "Event / Conference",
  customType: null,
  department: null,
  budget: null,
  scale: "MEDIUM",
  teamSize: null,
  constraints: null,
  knownDeliverables: null,
  userPosition: "Project Manager",
  clarifications: [],
  calendar: { workingDays: "Sunday to Thursday", note: "Friday and Saturday are the weekend." },
};

const answerSchema = z.object({ answer: z.number().int(), word: z.string() });

for (const id of PROVIDER_IDS.filter((p): p is ProviderId => p !== "MOCK")) {
  const resolved = configured.get(id);
  describe.skipIf(!resolved)(`live: ${PROVIDER_LABELS[id]}`, () => {
    const provider = () => createProvider(resolved!.target);

    it("testConnection succeeds", async () => {
      const r = await provider().testConnection();
      expect(r.error ?? "").toBe("");
      expect(r.ok).toBe(true);
    });

    it("listModels returns an array", async () => {
      expect(Array.isArray(await provider().listModels())).toBe(true);
    });

    it("generateStructured returns schema-valid data and token usage", async () => {
      const { data, usage } = await withTransientRetry(
        () =>
          provider().generateStructured({
            system: "You answer with JSON only, matching the requested schema.",
            messages: [{ role: "user", content: 'Return answer = 7 and word = "ok".' }],
            schema: answerSchema,
            schemaName: "live_smoke",
            model: resolved!.model,
            temperature: 0,
            maxTokens: 200,
          }),
        LIVE_RETRY
      );
      expect(answerSchema.safeParse(data).success).toBe(true);
      expect(data.answer).toBe(7);
      expect(usage.inputTokens).toBeGreaterThan(0);
    }, 400_000);

    it("accepts the real clarifying-questions schema and returns valid questions", async () => {
      const { data } = await withTransientRetry(
        () =>
          provider().generateStructured({
            system: CLARIFYING_SYSTEM,
            messages: [{ role: "user", content: JSON.stringify({ project: projectContext }) }],
            schema: clarifyingQuestionsSchema,
            schemaName: "clarifying_questions",
            model: resolved!.model,
          }),
        LIVE_RETRY
      );
      expect(data.questions.length).toBeGreaterThanOrEqual(1);
      expect(data.questions.length).toBeLessThanOrEqual(6);
    }, 400_000);

    it("accepts the real WBS schema and returns a plan that passes the wizard's validation", async () => {
      const { data, usage } = await withTransientRetry(
        () =>
          provider().generateStructured({
            system: WBS_SYSTEM,
            messages: [{ role: "user", content: JSON.stringify({ project: projectContext }) }],
            schema: generateWbsSchema,
            schemaName: "wbs",
            model: resolved!.model,
          }),
        LIVE_RETRY
      );
      expect(usage.outputTokens).toBeGreaterThan(0);
      // Same conversion and checks as the capability's finalize step.
      const { plan } = planFromAI(data);
      const errors = validatePlan(plan, STANDARD_KEYS).filter((i) => i.severity === "error");
      expect(errors.map((e) => e.message)).toEqual([]);
      expect(hasErrors(errors)).toBe(false);
      expect(plan.workstreams.length).toBeGreaterThanOrEqual(3);
      expect(plan.activities.length).toBeGreaterThanOrEqual(15);
    }, 600_000);

    it("accepts the real stakeholder schema and returns a valid register", async () => {
      const library = [
        { role: "Project Sponsor", external: false, concerns: "Business case and budget" },
        { role: "Works Council", external: false, concerns: "Staff consultation" },
      ];
      const { data } = await withTransientRetry(
        () =>
          provider().generateStructured({
            system: STAKEHOLDERS_SYSTEM,
            messages: [
              {
                role: "user",
                content: JSON.stringify({
                  project: { ...projectContext, stakeholderLibrary: library, highThreshold: 4 },
                }),
              },
            ],
            schema: suggestStakeholdersSchema,
            schemaName: "stakeholders",
            model: resolved!.model,
          }),
        LIVE_RETRY
      );
      // Same conversion and checks as the capability's finalize step and the register's save.
      const { rows } = stakeholdersFromAI(data, library, 4);
      expect(rows.length).toBeGreaterThanOrEqual(3);
      expect(stakeholderListSchema.safeParse(rows).success).toBe(true);
    }, 600_000);
  });
}

describe("live: configuration", () => {
  it("reports which providers are configured (no secrets)", () => {
    console.log(
      `Live providers configured: ${[...configured.keys()].join(", ") || "none (all skipped)"}`
    );
    expect(true).toBe(true);
  });
});
