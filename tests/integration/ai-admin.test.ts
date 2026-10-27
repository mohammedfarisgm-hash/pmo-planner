import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { signupOrganization, createOrgUser, type Actor } from "@/server/accounts";
import {
  getUsageReport,
  listProviderConfigs,
  listProviderModels,
  removeProviderConfig,
  saveChain,
  saveProviderConfig,
  savePricing,
  saveRouting,
  testProviderConnection,
} from "@/server/ai-admin";
import { resolveChain } from "@/lib/ai/config";
import { runCapability } from "@/lib/ai/orchestrator";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { ForbiddenError } from "@/lib/auth/permissions";
import { decryptJson } from "@/lib/crypto/encryption";
import { newState, startFakeAI } from "../helpers/fake-ai-server";

const tag = `ai${Date.now()}`;
const SECRET = "sk-live-VERY-SECRET-abcdefghijkl";
const SECRET2 = "sk-ant-ANOTHER-SECRET-mnopqrstuv";
let A: Actor;
let B: Actor;
let member: Actor;
let orgA = "";
let orgB = "";
let fake: { url: string; close: () => Promise<void> };
const state = newState();

beforeAll(async () => {
  fake = await startFakeAI(state);
  const mk = async (label: string) => {
    const { organization, user } = await signupOrganization({
      name: label,
      email: `${label}-${tag}@example.test`,
      password: "password123",
      organizationName: `${label} ${tag}`,
    });
    return {
      actor: { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" } as Actor,
      orgId: organization.id,
    };
  };
  const a = await mk("aia");
  const b = await mk("aib");
  A = a.actor;
  B = b.actor;
  orgA = a.orgId;
  orgB = b.orgId;
  const { user } = await createOrgUser(A, {
    name: "m",
    email: `m-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  member = { userId: user.id, organizationId: orgA, role: "PROJECT_MANAGER" };
});

afterAll(async () => {
  await fake.close();
  for (const id of [orgA, orgB])
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  await prisma.$disconnect();
});

const schema = z.object({ n: z.number() });
const run = (actor: Actor, capability: "GENERATE_WBS" | "STATUS_SUMMARY" = "GENERATE_WBS") =>
  runCapability({
    organizationId: actor.organizationId,
    userId: actor.userId,
    capability,
    promptVersion: "test-v1",
    system: "s",
    messages: [{ role: "user", content: "go" }],
    schema,
    template: () => ({ n: -1 }),
  });

describe("credentials: encrypted at rest, masked, never exposed", () => {
  it("stores ciphertext only, with a masked hint", async () => {
    const view = await saveProviderConfig(A, {
      providerId: "OPENAI",
      enabled: true,
      apiKey: SECRET,
      baseUrl: `${fake.url}/v1`,
      defaultModel: "configured-model-1",
    });
    const row = await prisma.aIProviderConfig.findFirstOrThrow({
      where: { organizationId: orgA, providerId: "OPENAI" },
    });
    expect(row.encryptedCredentials).toBeTruthy();
    expect(row.encryptedCredentials).not.toContain(SECRET);
    expect(decryptJson<{ apiKey: string }>(row.encryptedCredentials!).apiKey).toBe(SECRET);
    expect(row.credentialHint).toBe("sk-l...ijkl");
    expect(view.hasCredentials).toBe(true);
    expect(view.credentialHint).toBe("sk-l...ijkl");
  });

  it("the data handed to the UI never contains the key, in any form", async () => {
    const views = await listProviderConfigs(A);
    const json = JSON.stringify(views);
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain("encryptedCredentials");
    expect(json.toLowerCase()).not.toContain("secretaccesskey");
    const saved = views.find((v) => v.providerId === "OPENAI")!;
    expect(Object.keys(saved)).not.toContain("apiKey");
  });

  it("a blank key on update keeps the stored key; a new key replaces it", async () => {
    await saveProviderConfig(A, {
      providerId: "OPENAI",
      enabled: true,
      apiKey: "",
      baseUrl: `${fake.url}/v1`,
      defaultModel: "configured-model-1",
    });
    let row = await prisma.aIProviderConfig.findFirstOrThrow({
      where: { organizationId: orgA, providerId: "OPENAI" },
    });
    expect(decryptJson<{ apiKey: string }>(row.encryptedCredentials!).apiKey).toBe(SECRET);
    await saveProviderConfig(A, {
      providerId: "OPENAI",
      enabled: true,
      apiKey: "sk-rotated-0000000000",
      baseUrl: `${fake.url}/v1`,
      defaultModel: "configured-model-1",
    });
    row = await prisma.aIProviderConfig.findFirstOrThrow({
      where: { organizationId: orgA, providerId: "OPENAI" },
    });
    expect(decryptJson<{ apiKey: string }>(row.encryptedCredentials!).apiKey).toBe(
      "sk-rotated-0000000000"
    );
    await saveProviderConfig(A, {
      providerId: "OPENAI",
      enabled: true,
      apiKey: SECRET,
      baseUrl: `${fake.url}/v1`,
      defaultModel: "configured-model-1",
    });
  });

  it("the audit log records AI changes but never any key material", async () => {
    const rows = await prisma.auditLog.findMany({
      where: { organizationId: orgA, entityType: "AIProviderConfig" },
    });
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const blob = JSON.stringify(rows);
    expect(blob).not.toContain(SECRET);
    expect(blob).not.toContain("sk-rotated-0000000000");
    expect(blob).not.toContain("encryptedCredentials");
    expect(
      rows.some(
        (r) => (r.after as { defaultModel?: string })?.defaultModel === "configured-model-1"
      )
    ).toBe(true);
  });

  it("only Org Admins can read or change AI settings", async () => {
    await expect(listProviderConfigs(member)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveProviderConfig(member, { providerId: "OPENAI", enabled: true, apiKey: "x".repeat(10) })
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(testProviderConnection(member, "OPENAI")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getUsageReport(member)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("another organization sees nothing of this org's providers", async () => {
    const theirs = await listProviderConfigs(B);
    expect(theirs.every((v) => !v.configured)).toBe(true);
    expect(JSON.stringify(theirs)).not.toContain("sk-l...ijkl");
    expect(await testProviderConnection(B, "OPENAI")).toMatchObject({ ok: false });
  });
});

describe("test connection and live model listing (real adapters over HTTP)", () => {
  it("testConnection succeeds against a healthy backend", async () => {
    const r = await testProviderConnection(A, "OPENAI");
    expect(r.ok).toBe(true);
  });
  it("listModels is populated from the provider's list-models API", async () => {
    const { models, error } = await listProviderModels(A, "OPENAI");
    expect(error).toBeNull();
    expect(models.map((m) => m.id)).toEqual(["alpha-model", "zeta-model"]);
  });
  it("a failing provider reports an error with the key scrubbed", async () => {
    state.failWith = { status: 401, message: `bad key ${SECRET}` };
    const r = await testProviderConnection(A, "OPENAI");
    state.failWith = undefined;
    expect(r.ok).toBe(false);
    expect(r.error).not.toContain(SECRET);
  });
  it("testing an unsaved provider asks the admin to save first", async () => {
    expect(await testProviderConnection(A, "GEMINI")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/save/i),
    });
  });
});

describe("switching provider/model takes effect immediately, no code change", () => {
  it("default provider drives the next call and the logged model comes from config", async () => {
    state.answer = { n: 1 };
    state.requests.length = 0;
    await saveProviderConfig(A, {
      providerId: "ANTHROPIC",
      enabled: true,
      apiKey: SECRET2,
      baseUrl: fake.url,
      defaultModel: "model-from-admin-ui",
    });
    await saveChain(A, {
      defaultProvider: "OPENAI",
      fallbacks: ["ANTHROPIC"],
      allowPmOverride: false,
    });
    resetRateLimits();
    let r = await run(A);
    expect(r).toMatchObject({
      source: "ai",
      providerId: "OPENAI",
      model: "configured-model-1",
      data: { n: 1 },
    });
    expect(state.requests.at(-1)!.body.model).toBe("configured-model-1");

    await saveChain(A, {
      defaultProvider: "ANTHROPIC",
      fallbacks: ["OPENAI"],
      allowPmOverride: false,
    });
    r = await run(A);
    expect(r).toMatchObject({
      source: "ai",
      providerId: "ANTHROPIC",
      model: "model-from-admin-ui",
    });
    expect(state.requests.at(-1)!.path).toContain("/v1/messages");

    await saveProviderConfig(A, {
      providerId: "ANTHROPIC",
      enabled: true,
      baseUrl: fake.url,
      defaultModel: "a-different-model",
    });
    r = await run(A);
    expect(r).toMatchObject({ model: "a-different-model" });
  });

  it("per-capability routing overrides the default for that capability only", async () => {
    await saveRouting(A, {
      capability: "STATUS_SUMMARY",
      targets: [{ providerId: "OPENAI", modelId: "summary-model" }],
    });
    expect(await run(A, "STATUS_SUMMARY")).toMatchObject({
      providerId: "OPENAI",
      model: "summary-model",
    });
    expect(await run(A, "GENERATE_WBS")).toMatchObject({ providerId: "ANTHROPIC" });
    await saveRouting(A, { capability: "STATUS_SUMMARY", targets: [] });
    expect(await run(A, "STATUS_SUMMARY")).toMatchObject({ providerId: "ANTHROPIC" });
  });

  it("the fallback chain works end to end: primary 500s, fallback answers, log flags it", async () => {
    await saveChain(A, {
      defaultProvider: "ANTHROPIC",
      fallbacks: ["OPENAI"],
      allowPmOverride: false,
    });
    const failing = { status: 500, message: "primary down" };
    // Fail only the Anthropic route by flipping state per request path.
    const orig = state.failWith;
    state.failWith = failing;
    const down = await run(A);
    expect(down.source).toBe("template"); // both fail while the whole fake is down
    state.failWith = orig;
    state.answer = { n: 2 };
    const before = await prisma.aIGenerationLog.count({ where: { organizationId: orgA } });
    await saveChain(A, { defaultProvider: "OPENAI", fallbacks: [], allowPmOverride: false });
    await saveProviderConfig(A, {
      providerId: "OPENAI",
      enabled: true,
      baseUrl: "http://127.0.0.1:1/v1",
      defaultModel: "configured-model-1",
    });
    await saveChain(A, {
      defaultProvider: "OPENAI",
      fallbacks: ["ANTHROPIC"],
      allowPmOverride: false,
    });
    const r = await run(A);
    expect(r).toMatchObject({
      source: "ai",
      providerId: "ANTHROPIC",
      fallbackUsed: true,
      data: { n: 2 },
    });
    const logs = await prisma.aIGenerationLog.findMany({
      where: { organizationId: orgA },
      orderBy: { createdAt: "asc" },
      skip: before,
    });
    const last2 = logs.slice(-2);
    expect(last2.map((l) => [l.providerId, l.success, l.fallbackUsed])).toEqual([
      ["OPENAI", false, false],
      ["ANTHROPIC", true, true],
    ]);
    expect(last2[1].promptVersion).toBe("test-v1");
    await saveProviderConfig(A, {
      providerId: "OPENAI",
      enabled: true,
      baseUrl: `${fake.url}/v1`,
      defaultModel: "configured-model-1",
    });
  });

  it("disabling every provider yields the template with the not-configured notice", async () => {
    for (const p of ["OPENAI", "ANTHROPIC"] as const) {
      await saveProviderConfig(A, {
        providerId: p,
        enabled: false,
        baseUrl: p === "OPENAI" ? `${fake.url}/v1` : fake.url,
        defaultModel: "x",
      });
    }
    const prev = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      const chain = await resolveChain({ organizationId: orgA, capability: "GENERATE_WBS" });
      expect(chain).toHaveLength(0);
      const r = await run(A);
      expect(r.source).toBe("template");
      if (r.source === "template") expect(r.notice.code).toBe("NOT_CONFIGURED");
    } finally {
      (process.env as Record<string, string>).NODE_ENV = prev ?? "test";
    }
  });

  it("outside production, no config and no env falls back to the Mock provider", async () => {
    const chain = await resolveChain({ organizationId: orgB, capability: "GENERATE_WBS" });
    expect(chain.map((c) => c.target.providerId)).toEqual(["MOCK"]);
    expect((await run(B)).source).toBe("ai");
  });

  it("priority is DB > env: an org with its own config ignores env providers", async () => {
    const saved = { k: process.env.OPENAI_API_KEY, m: process.env.OPENAI_MODEL };
    process.env.OPENAI_API_KEY = "env-key-0000";
    process.env.OPENAI_MODEL = "env-model";
    try {
      const chainB = await resolveChain({ organizationId: orgB, capability: "GENERATE_WBS" });
      expect(chainB[0]).toMatchObject({ source: "env", model: "env-model" });
      await saveProviderConfig(B, {
        providerId: "OLLAMA",
        enabled: true,
        baseUrl: fake.url,
        defaultModel: "db-model",
      });
      await saveChain(B, { defaultProvider: "OLLAMA", fallbacks: [], allowPmOverride: false });
      const after = await resolveChain({ organizationId: orgB, capability: "GENERATE_WBS" });
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ source: "db", model: "db-model" });
    } finally {
      if (saved.k === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = saved.k;
      if (saved.m === undefined) delete process.env.OPENAI_MODEL;
      else process.env.OPENAI_MODEL = saved.m;
    }
  });
});

describe("usage logging, pricing and caps (real DB)", () => {
  it("logs tokens and a cost computed from admin-entered pricing", async () => {
    await saveProviderConfig(A, {
      providerId: "OPENAI",
      enabled: true,
      baseUrl: `${fake.url}/v1`,
      defaultModel: "priced-model",
    });
    await saveChain(A, { defaultProvider: "OPENAI", fallbacks: [], allowPmOverride: false });
    await savePricing(A, {
      providerId: "OPENAI",
      modelId: "priced-model",
      inputCostPerM: 2,
      outputCostPerM: 10,
    });
    state.answer = { n: 3 };
    await run(A);
    const log = await prisma.aIGenerationLog.findFirstOrThrow({
      where: { organizationId: orgA, modelId: "priced-model", success: true },
      orderBy: { createdAt: "desc" },
    });
    expect(log.tokensIn).toBe(11);
    expect(log.tokensOut).toBe(5);
    expect(Number(log.estimatedCostUsd)).toBeCloseTo((11 / 1e6) * 2 + (5 / 1e6) * 10, 4);
    expect(log.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("enforces a monthly token cap, then recovers when raised", async () => {
    resetRateLimits();
    await saveProviderConfig(A, {
      providerId: "OPENAI",
      enabled: true,
      baseUrl: `${fake.url}/v1`,
      defaultModel: "priced-model",
      monthlyTokenCap: 1,
    });
    const capped = await run(A);
    expect(capped.source).toBe("template");
    await saveProviderConfig(A, {
      providerId: "OPENAI",
      enabled: true,
      baseUrl: `${fake.url}/v1`,
      defaultModel: "priced-model",
      monthlyTokenCap: 10_000_000,
    });
    expect((await run(A)).source).toBe("ai");
  });

  it("the usage report aggregates by provider, model and user for this org only", async () => {
    const report = await getUsageReport(A);
    expect(report.totalCalls).toBeGreaterThan(0);
    expect(report.byProvider.map((r) => r.key)).toContain("OPENAI");
    expect(report.byModel.some((r) => r.key === "OPENAI/priced-model")).toBe(true);
    expect(report.byUser.some((r) => r.label === "aia")).toBe(true);
    const theirs = await getUsageReport(B);
    expect(theirs.byModel.every((r) => !r.key.includes("priced-model"))).toBe(true);
  });

  it("removing a provider deletes its routing and is audited", async () => {
    await saveRouting(A, {
      capability: "GENERATE_RACI",
      targets: [{ providerId: "OPENAI", modelId: null }],
    });
    await removeProviderConfig(A, "OPENAI");
    const left = await prisma.aICapabilityRouting.count({
      where: { organizationId: orgA, providerId: "OPENAI" },
    });
    expect(left).toBe(0);
    const audit = await prisma.auditLog.findFirst({
      where: { organizationId: orgA, entityType: "AIProviderConfig", action: "DELETE" },
    });
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).not.toContain(SECRET);
  });
});
