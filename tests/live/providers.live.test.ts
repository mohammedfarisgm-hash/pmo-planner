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
import { statusSummarySchema } from "@/lib/ai/schema/status-summary";
import { STATUS_SUMMARY_SYSTEM } from "@/lib/ai/prompts/status-summary";
import { finalizeStatusSummary } from "@/lib/ai/capabilities/status-summary";
import { statusFacts } from "@/lib/exports/status-facts";
import { sampleModel } from "../helpers/export-model";
import { STAKEHOLDERS_SYSTEM } from "@/lib/ai/prompts/stakeholders";
import { stakeholdersFromAI } from "@/lib/stakeholders/suggest";
import { stakeholderListSchema } from "@/lib/stakeholders/model";
import { generateRaciSchema } from "@/lib/ai/schema/raci";
import { generateRisksSchema } from "@/lib/ai/schema/risks";
import { generateCommPlanSchema } from "@/lib/ai/schema/comms";
import { tailorTemplateSchema } from "@/lib/ai/schema/templates";
import { TAILOR_SYSTEM } from "@/lib/ai/prompts/templates";
import { builtInContent } from "@/lib/templates/copy";
import { applyTailoring, tailorBrief } from "@/lib/templates/tailor";
import { templatePlan } from "@/lib/plan/templates";
import { RACI_SYSTEM, RISKS_SYSTEM, COMMS_SYSTEM } from "@/lib/ai/prompts/raci-risks-comms";
import { raciFromAI } from "@/lib/raci/from-ai";
import { raciListSchema } from "@/lib/raci/model";
import { risksFromAI } from "@/lib/risks/from-ai";
import { riskListSchema } from "@/lib/risks/model";
import { commsFromAI } from "@/lib/comms/from-ai";
import { commListSchema } from "@/lib/comms/model";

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

    it("accepts the real status-summary schema and returns text that uses only the facts", async () => {
      const facts = statusFacts(sampleModel());
      const { data } = await withTransientRetry(
        () =>
          provider().generateStructured({
            system: STATUS_SUMMARY_SYSTEM,
            messages: [{ role: "user", content: JSON.stringify({ facts }, null, 1) }],
            schema: statusSummarySchema,
            schemaName: "status_summary",
            model: resolved!.model,
          }),
        LIVE_RETRY
      );
      // The capability's own checks: no figure that is not in the facts. A model that invents one fails here.
      const out = finalizeStatusSummary(facts, data);
      expect(out.text.headline.length).toBeGreaterThan(4);
      expect(out.text.highlights.length).toBeGreaterThanOrEqual(2);
    }, 600_000);

    it("accepts the real RACI, risk and communication-plan schemas and returns valid data", async () => {
      const ask = (system: string, content: unknown, schema: never, schemaName: string) =>
        withTransientRetry(
          () =>
            provider().generateStructured({
              system,
              messages: [{ role: "user", content: JSON.stringify(content) }],
              schema,
              schemaName,
              model: resolved!.model,
            }),
          LIVE_RETRY
        );
      const stakeholders = [
        {
          key: "s1",
          name: "Project Manager",
          roleOnProject: "Runs the project",
          quadrant: "MANAGE_CLOSELY",
        },
        {
          key: "s2",
          name: "Project Sponsor",
          roleOnProject: "Funds and approves",
          quadrant: "MANAGE_CLOSELY",
        },
        {
          key: "s3",
          name: "Venue Manager",
          roleOnProject: "Hosts the event",
          quadrant: "KEEP_INFORMED",
        },
      ];
      const activities = [
        {
          key: "a1",
          wbsCode: "1.1",
          name: "Book the venue",
          ownerRole: "Logistics Lead",
          isGate: false,
          workstream: "w1",
        },
        {
          key: "a2",
          wbsCode: "1.2",
          name: "Plan Approval",
          ownerRole: "Project Manager",
          isGate: true,
          workstream: "w1",
        },
      ];
      const raci = await ask(
        RACI_SYSTEM,
        { project: projectContext, stakeholders, activities },
        generateRaciSchema as never,
        "raci"
      );
      const cells = raciFromAI(
        raci.data as never,
        new Map([
          ["a1", "A1"],
          ["a2", "A2"],
        ]),
        new Map([
          ["s1", "S1"],
          ["s2", "S2"],
          ["s3", "S3"],
        ])
      ).cells;
      expect(cells.length).toBeGreaterThan(0);
      expect(raciListSchema.safeParse(cells).success).toBe(true);

      const risks = await ask(
        RISKS_SYSTEM,
        {
          project: projectContext,
          workstreams: [{ key: "w1", name: "Venue and logistics" }],
          activities,
        },
        generateRisksSchema as never,
        "risks"
      );
      const { rows } = risksFromAI(
        risks.data as never,
        new Map([["w1", "W1"]]),
        new Map([
          ["a1", "A1"],
          ["a2", "A2"],
        ]),
        [{ id: "W1", name: "Venue and logistics" }]
      );
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(riskListSchema.safeParse(rows).success).toBe(true);

      const comms = await ask(
        COMMS_SYSTEM,
        { project: projectContext, stakeholders },
        generateCommPlanSchema as never,
        "comm_plan"
      );
      const out = commsFromAI(
        comms.data as never,
        new Map([
          ["s1", "S1"],
          ["s2", "S2"],
          ["s3", "S3"],
        ]),
        [
          {
            id: "S1",
            name: "Project Manager",
            isExternal: false,
            quadrant: "MANAGE_CLOSELY",
            concerns: "",
          },
          {
            id: "S2",
            name: "Project Sponsor",
            isExternal: false,
            quadrant: "MANAGE_CLOSELY",
            concerns: "",
          },
          {
            id: "S3",
            name: "Venue Manager",
            isExternal: true,
            quadrant: "KEEP_INFORMED",
            concerns: "",
          },
        ]
      ).rows;
      expect(out.length).toBeGreaterThanOrEqual(3);
      expect(commListSchema.safeParse(out).success).toBe(true);
    }, 900_000);

    it("accepts the real template-tailoring schema and returns changes the template rules accept", async () => {
      const content = builtInContent(templatePlan("EVENT_CONFERENCE"));
      const { data } = await withTransientRetry(
        () =>
          provider().generateStructured({
            system: TAILOR_SYSTEM,
            messages: [
              {
                role: "user",
                content: JSON.stringify({
                  project: projectContext,
                  template: tailorBrief(content),
                }),
              },
            ],
            schema: tailorTemplateSchema as never,
            schemaName: "tailor_template",
            model: resolved!.model,
          }),
        LIVE_RETRY
      );
      // The answer goes through the same rules as in the app: a bad change would throw here.
      const out = applyTailoring(content, data as never);
      expect(out.content.activities.length).toBeGreaterThan(20);
      expect(out.content.activities.filter((a) => a.standardKey).length).toBe(
        content.activities.filter((a) => a.standardKey).length
      );
    }, 400_000);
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
