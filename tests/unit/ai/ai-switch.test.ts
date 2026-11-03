import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { aiSwitchedOff, resolveChain, strayAiSwitch } from "@/lib/ai/config";
import { AIConfigError } from "@/lib/ai/errors";
import { runCapability, type Deps, type LogEntry } from "@/lib/ai/orchestrator";
import { isTestMode } from "@/lib/test-mode";

// AI_DEFAULT_PROVIDER=none turns the AI off so a test gets the real built-in template path. Like APP_FIXED_TODAY it is
// for tests only: outside test mode it is REFUSED (an error on the first AI use, and a red banner), never ignored and
// never turned into a template.
const outsideTestMode = () => {
  vi.stubEnv("VITEST", "");
  vi.stubEnv("APP_E2E", "");
};
afterEach(() => vi.unstubAllEnvs());

describe("the switch in test mode", () => {
  it("is on for 'none' (any case, with spaces), and shows no banner", () => {
    for (const v of ["none", "None", " NONE "]) {
      vi.stubEnv("AI_DEFAULT_PROVIDER", v);
      expect(isTestMode()).toBe(true);
      expect(aiSwitchedOff()).toBe(true);
      expect(strayAiSwitch()).toBeNull();
    }
  });

  it("is off for anything else, including a real provider name and an empty value", () => {
    for (const v of ["MOCK", "ANTHROPIC", "OPENAI", ""]) {
      vi.stubEnv("AI_DEFAULT_PROVIDER", v);
      expect(aiSwitchedOff(), v).toBe(false);
      expect(strayAiSwitch(), v).toBeNull();
    }
  });

  it("resolveChain then has no provider at all (and does not touch the database)", async () => {
    vi.stubEnv("AI_DEFAULT_PROVIDER", "none");
    await expect(
      resolveChain({ organizationId: "org1", capability: "GENERATE_WBS" })
    ).resolves.toEqual([]);
  });
});

describe("the switch outside test mode is refused loudly", () => {
  it("throws an AIConfigError that says what to do, and reports itself for the banner", () => {
    outsideTestMode();
    vi.stubEnv("AI_DEFAULT_PROVIDER", "none");
    expect(isTestMode()).toBe(false);
    expect(() => aiSwitchedOff()).toThrow(AIConfigError);
    expect(() => aiSwitchedOff()).toThrow(/test-only switch/);
    expect(strayAiSwitch()).toBe("none");
  });

  it("is refused in production even with APP_E2E set", () => {
    outsideTestMode();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_E2E", "1");
    vi.stubEnv("AI_DEFAULT_PROVIDER", "none");
    expect(isTestMode()).toBe(false);
    expect(() => aiSwitchedOff()).toThrow(AIConfigError);
    expect(strayAiSwitch()).toBe("none");
  });

  it("resolveChain rejects instead of returning an empty chain", async () => {
    outsideTestMode();
    vi.stubEnv("AI_DEFAULT_PROVIDER", "none");
    await expect(
      resolveChain({ organizationId: "org1", capability: "GENERATE_WBS" })
    ).rejects.toBeInstanceOf(AIConfigError);
  });
});

describe("runCapability and the switch", () => {
  const schema = z.object({ n: z.number() });
  const logs: LogEntry[] = [];
  const created: unknown[] = [];
  const deps = (): Deps => ({
    resolveChain, // the REAL one: this is the path a server takes
    createProvider: (t) => {
      created.push(t);
      throw new Error("no provider should be created");
    },
    getUsage: async () => ({ costUsd: 0, tokens: 0 }),
    getPricing: async () => null,
    writeLog: async (e) => void logs.push(e),
    rateLimit: () => {},
    allowPmOverride: async () => false,
  });
  const request = (template: () => { n: number }) => ({
    organizationId: "org1",
    userId: "u1",
    capability: "GENERATE_WBS" as const,
    promptVersion: "v1",
    system: "sys",
    messages: [{ role: "user" as const, content: "go" }],
    schema,
    template,
  });

  it("outside test mode the error is NOT swallowed by the template fallback", async () => {
    outsideTestMode();
    vi.stubEnv("AI_DEFAULT_PROVIDER", "none");
    logs.length = 0;
    created.length = 0;
    const template = vi.fn(() => ({ n: -1 }));
    await expect(runCapability(request(template), deps())).rejects.toBeInstanceOf(AIConfigError);
    expect(template).not.toHaveBeenCalled(); // no quiet "built-in template" answer
    expect(created).toHaveLength(0);
    expect(logs).toHaveLength(0);
  });

  it("in test mode it answers with the built-in template and never creates a provider", async () => {
    vi.stubEnv("AI_DEFAULT_PROVIDER", "none");
    logs.length = 0;
    created.length = 0;
    const r = await runCapability(
      request(() => ({ n: -1 })),
      deps()
    );
    expect(r).toMatchObject({ source: "template", data: { n: -1 } });
    expect(created).toHaveLength(0);
  });
});
