import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { failureSentence, ProviderError } from "@/lib/ai/errors";

/**
 * What the AI settings actions answer with when something is refused: a sentence, in the reader's language. Two things
 * used to reach the page as they were: a refused field arrived as the validation library's whole list of issues in JSON,
 * and a failed connection test was English whatever the reader's language.
 */
let locale = "en";
const failWith = vi.hoisted(() => ({ save: null as unknown, test: null as unknown }));

vi.mock("@/i18n/request", () => ({ requestLocale: async () => locale }));
vi.mock("@/lib/auth/session", () => ({
  requireActor: async () => ({ userId: "u1", organizationId: "o1", role: "ORG_ADMIN" }),
}));
vi.mock("@/server/ai-admin", () => ({
  saveProviderConfig: vi.fn(async () => {
    throw failWith.save;
  }),
  testProviderConnection: vi.fn(async () => failWith.test),
  listProviderModels: vi.fn(),
  removePricing: vi.fn(),
  removeProviderConfig: vi.fn(),
  saveChain: vi.fn(),
  saveRouting: vi.fn(),
  savePricing: vi.fn(),
}));

const form = () => {
  const fd = new FormData();
  fd.set("providerId", "OPENAI");
  return fd;
};
const refusal = (schema: z.ZodType, value: unknown) => {
  const r = schema.safeParse(value);
  if (r.success) throw new Error("the value was meant to be refused");
  return r.error;
};

beforeEach(() => {
  locale = "en";
});

describe("a field the AI settings refuse", () => {
  it("is answered with the field and what is wrong, not with the list of issues as JSON", async () => {
    const { saveProviderAction } = await import("@/app/(app)/admin/ai/actions");
    failWith.save = refusal(z.object({ temperature: z.number().max(2) }), { temperature: 5 });
    const en = await saveProviderAction({}, form());
    expect(en).toEqual({
      ok: false,
      message: "temperature: Too big: expected number to be <=2",
    });
    expect(en.message).not.toMatch(/[[{"]/);

    locale = "ar";
    const ar = await saveProviderAction({}, form());
    expect(ar).toEqual({ ok: false, message: "temperature: المقدار يجب ألا يزيد على 2" });
  });

  it("a message of ours on the rule is kept, and a rule with no field has no path in front", async () => {
    const { saveProviderAction } = await import("@/app/(app)/admin/ai/actions");
    failWith.save = refusal(z.string().min(1, "Choose a model."), "");
    expect((await saveProviderAction({}, form())).message).toBe("Choose a model.");
  });

  it("another error of the service still arrives as its own sentence", async () => {
    const { saveProviderAction } = await import("@/app/(app)/admin/ai/actions");
    failWith.save = new Error("Bedrock requires an AWS region");
    expect((await saveProviderAction({}, form())).message).toBe("Bedrock requires an AWS region");
    locale = "ar";
    expect((await saveProviderAction({}, form())).message).toBe("يتطلب Bedrock منطقة AWS");
  });
});

describe("a connection test that fails", () => {
  it("says what kind of failure it was in the reader's language and keeps the provider's own words", async () => {
    const { testConnectionAction } = await import("@/app/(app)/admin/ai/actions");
    const body = '401 {"error":{"message":"Incorrect API key provided"}}';
    const sentence = failureSentence(new ProviderError("OPENAI", "auth", body));
    failWith.test = { ok: false, error: sentence, latencyMs: 12 };
    expect((await testConnectionAction({}, form())).message).toBe(
      `The provider refused the API key or credentials. Check them and save again. The provider said: ${body}`
    );
    locale = "ar";
    expect((await testConnectionAction({}, form())).message).toBe(
      `رفض المزوّد مفتاح API أو بيانات الاعتماد. تحقّق منها واحفظ من جديد. قال المزوّد: ${body}`
    );
    failWith.test = { ok: false, error: "Save the provider settings first.", latencyMs: 0 };
    expect((await testConnectionAction({}, form())).message).toMatch(/[؀-ۿ]/);
    failWith.test = { ok: true, latencyMs: 40 };
    expect((await testConnectionAction({}, form())).message).toMatch(/40/);
    expect((await testConnectionAction({}, form())).message).toMatch(/[؀-ۿ]/);
  });
});
