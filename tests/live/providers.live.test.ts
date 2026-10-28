import { describe, expect, it } from "vitest";
import { z } from "zod";
import { envTargets } from "@/lib/ai/config";
import { createProvider, PROVIDER_LABELS } from "@/lib/ai/providers";
import { PROVIDER_IDS, type ProviderId } from "@/lib/ai/types";

/**
 * Minimal live smoke tests against REAL providers. Run with `npm run test:live`.
 * Never part of `npm run ci`. A provider is exercised only when it is fully
 * configured through env vars (key + model, see .env.example); every other
 * provider is reported as skipped. Models always come from env, never from code.
 * Full per-provider coverage is planned for Phase 10.
 */
const configured = new Map(envTargets().map((t) => [t.target.providerId, t]));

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
      const { data, usage } = await provider().generateStructured({
        system: "You answer with JSON only, matching the requested schema.",
        messages: [{ role: "user", content: 'Return answer = 7 and word = "ok".' }],
        schema: answerSchema,
        schemaName: "live_smoke",
        model: resolved!.model,
        temperature: 0,
        maxTokens: 200,
      });
      expect(answerSchema.safeParse(data).success).toBe(true);
      expect(data.answer).toBe(7);
      expect(usage.inputTokens).toBeGreaterThan(0);
    }, 60_000);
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
