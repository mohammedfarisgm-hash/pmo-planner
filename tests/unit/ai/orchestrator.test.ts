import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  runCapability,
  MAX_VALIDATION_RETRIES,
  type Deps,
  type LogEntry,
} from "@/lib/ai/orchestrator";
import type { ResolvedTarget } from "@/lib/ai/config";
import { AIValidationError, ProviderError, RateLimitError } from "@/lib/ai/errors";
import {
  enforceRateLimit,
  InMemoryRateLimitStore,
  resetRateLimits,
  setRateLimitStore,
  type RateLimitStore,
} from "@/lib/ai/rate-limit";
import { capExceeded, computeCostUsd } from "@/lib/ai/cost";
import type { LLMProvider, StructuredRequest } from "@/lib/ai/types";

const schema = z.object({ n: z.number() });
type Out = z.infer<typeof schema>;
const TEMPLATE: Out = { n: -1 };

type Behaviour = (
  req: StructuredRequest<unknown>,
  call: number
) => Promise<{ data: unknown; usage: { inputTokens: number; outputTokens: number } }>;

function fakeProvider(
  id: "OPENAI" | "ANTHROPIC" | "OLLAMA",
  behave: Behaviour
): { provider: LLMProvider; calls: StructuredRequest<unknown>[] } {
  const calls: StructuredRequest<unknown>[] = [];
  const provider = {
    id,
    capabilities: { structuredOutput: true, streaming: false, promptCaching: id === "ANTHROPIC" },
    listModels: async () => [],
    testConnection: async () => ({ ok: true, latencyMs: 0 }),
    stream: async function* () {},
    generateStructured: async (req: StructuredRequest<unknown>) => {
      calls.push(req);
      return behave(req, calls.length) as never;
    },
  } as LLMProvider;
  return { provider, calls };
}

const ok =
  (n: number): Behaviour =>
  async () => ({ data: { n }, usage: { inputTokens: 1000, outputTokens: 500 } });
const providerErr =
  (kind: "server" | "auth" | "timeout" = "server"): Behaviour =>
  async () => {
    throw new ProviderError("OPENAI", kind, `${kind} failure`);
  };
const invalid: Behaviour = async () => {
  throw new AIValidationError("n: expected number", '{"n":"x"}');
};

function target(
  providerId: "OPENAI" | "ANTHROPIC" | "OLLAMA",
  extra: Partial<ResolvedTarget> = {}
): ResolvedTarget {
  return {
    target: { providerId, credentials: {} },
    model: `${providerId}-configured`,
    timeoutMs: 5000,
    source: "db",
    ...extra,
  };
}

interface Harness {
  deps: Deps;
  logs: LogEntry[];
  used: Record<string, { costUsd: number; tokens: number }>;
  pricing: Record<string, { inputCostPerM: number; outputCostPerM: number }>;
}

function harness(
  chain: ResolvedTarget[],
  providers: Record<string, LLMProvider>,
  allowOverride = false
): Harness {
  const h: Harness = { logs: [], used: {}, pricing: {}, deps: undefined as never };
  h.deps = {
    resolveChain: async (o) =>
      o.override && o.allowOverride
        ? [
            target(o.override.providerId as "OPENAI", { model: o.override.model ?? "ovr" }),
            ...chain,
          ]
        : chain,
    createProvider: (t) => providers[t.providerId],
    getUsage: async (_o, p) => h.used[p] ?? { costUsd: 0, tokens: 0 },
    getPricing: async (_o, p, m) => h.pricing[`${p}:${m}`] ?? null,
    writeLog: async (e) => void h.logs.push(e),
    rateLimit: () => {},
    allowPmOverride: async () => allowOverride,
  };
  return h;
}

const base = {
  organizationId: "org1",
  userId: "u1",
  capability: "GENERATE_WBS" as const,
  promptVersion: "v1",
  system: "sys",
  messages: [{ role: "user" as const, content: "go" }],
  schema,
  template: () => TEMPLATE,
};

describe("runCapability: happy path", () => {
  it("returns AI data and logs one success with tokens, cost, model and prompt version", async () => {
    const a = fakeProvider("OPENAI", ok(7));
    const h = harness([target("OPENAI")], { OPENAI: a.provider });
    h.pricing["OPENAI:OPENAI-configured"] = { inputCostPerM: 2, outputCostPerM: 10 };
    const r = await runCapability(base, h.deps);
    expect(r).toMatchObject({
      source: "ai",
      data: { n: 7 },
      providerId: "OPENAI",
      model: "OPENAI-configured",
      fallbackUsed: false,
    });
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatchObject({
      success: true,
      fallbackUsed: false,
      promptVersion: "v1",
      capability: "GENERATE_WBS",
    });
    expect(h.logs[0].usage).toEqual({ inputTokens: 1000, outputTokens: 500 });
    expect(h.logs[0].costUsd).toBeCloseTo(0.002 + 0.005, 8);
  });

  it("records no cost (not a guess) when the admin entered no pricing", async () => {
    const h = harness([target("OPENAI")], { OPENAI: fakeProvider("OPENAI", ok(1)).provider });
    await runCapability(base, h.deps);
    expect(h.logs[0].costUsd).toBeNull();
  });

  it("passes the configured model and enables caching only for providers that support it", async () => {
    const a = fakeProvider("ANTHROPIC", ok(1));
    const o = fakeProvider("OPENAI", ok(1));
    await runCapability(base, harness([target("ANTHROPIC")], { ANTHROPIC: a.provider }).deps);
    await runCapability(base, harness([target("OPENAI")], { OPENAI: o.provider }).deps);
    expect(a.calls[0].model).toBe("ANTHROPIC-configured");
    expect(a.calls[0].cacheSystem).toBe(true);
    expect(o.calls[0].cacheSystem).toBe(false);
  });
});

describe("validation retries", () => {
  it("retries up to 2 times sending the validation error back, then succeeds", async () => {
    const a = fakeProvider("OPENAI", async (_r, call) =>
      call < 3 ? invalid(_r, call) : ok(9)(_r, call)
    );
    const h = harness([target("OPENAI")], { OPENAI: a.provider });
    const r = await runCapability(base, h.deps);
    expect(r).toMatchObject({ source: "ai", data: { n: 9 } });
    expect(a.calls).toHaveLength(3);
    const retryMsgs = a.calls[1].messages;
    expect(retryMsgs.length).toBe(base.messages.length + 2);
    expect(retryMsgs.at(-1)!.content).toContain("n: expected number");
    expect(retryMsgs.at(-2)).toMatchObject({ role: "assistant", content: '{"n":"x"}' });
    expect(h.logs.filter((l) => !l.success)).toHaveLength(2);
    expect(h.logs.at(-1)!.success).toBe(true);
  });

  it("gives up on a provider after exactly 1 + MAX retries and falls to the next", async () => {
    const a = fakeProvider("OPENAI", invalid);
    const b = fakeProvider("ANTHROPIC", ok(5));
    const h = harness([target("OPENAI"), target("ANTHROPIC")], {
      OPENAI: a.provider,
      ANTHROPIC: b.provider,
    });
    const r = await runCapability(base, h.deps);
    expect(a.calls).toHaveLength(1 + MAX_VALIDATION_RETRIES);
    expect(r).toMatchObject({ source: "ai", providerId: "ANTHROPIC", fallbackUsed: true });
  });
});

describe("fallback chain", () => {
  it("moves to the next provider on a provider error and flags fallbackUsed in the log", async () => {
    const a = fakeProvider("OPENAI", providerErr("server"));
    const b = fakeProvider("ANTHROPIC", ok(2));
    const h = harness([target("OPENAI"), target("ANTHROPIC")], {
      OPENAI: a.provider,
      ANTHROPIC: b.provider,
    });
    const r = await runCapability(base, h.deps);
    expect(r).toMatchObject({ source: "ai", providerId: "ANTHROPIC", fallbackUsed: true });
    expect(a.calls).toHaveLength(1); // provider errors are not retried on the same provider
    expect(h.logs.map((l) => [l.providerId, l.success, l.fallbackUsed])).toEqual([
      ["OPENAI", false, false],
      ["ANTHROPIC", true, true],
    ]);
  });

  it("an unexpected non-provider exception is also treated as a provider failure", async () => {
    const a = fakeProvider("OPENAI", async () => {
      throw new Error("socket exploded");
    });
    const b = fakeProvider("OLLAMA", ok(3));
    const h = harness([target("OPENAI"), target("OLLAMA")], {
      OPENAI: a.provider,
      OLLAMA: b.provider,
    });
    expect(await runCapability(base, h.deps)).toMatchObject({ source: "ai", providerId: "OLLAMA" });
  });

  it("a provider that cannot be constructed is skipped", async () => {
    const b = fakeProvider("ANTHROPIC", ok(4));
    const h = harness([target("OPENAI"), target("ANTHROPIC")], { ANTHROPIC: b.provider });
    h.deps.createProvider = (t) => {
      if (t.providerId === "OPENAI") throw new Error("Azure OpenAI requires an endpoint");
      return b.provider;
    };
    expect(await runCapability(base, h.deps)).toMatchObject({
      source: "ai",
      providerId: "ANTHROPIC",
    });
  });
});

describe("template fallback", () => {
  it("returns the built-in template with a friendly notice when every provider fails", async () => {
    const h = harness([target("OPENAI"), target("ANTHROPIC")], {
      OPENAI: fakeProvider("OPENAI", providerErr()).provider,
      ANTHROPIC: fakeProvider("ANTHROPIC", invalid).provider,
    });
    const r = await runCapability(base, h.deps);
    expect(r.source).toBe("template");
    if (r.source === "template") {
      expect(r.data).toEqual(TEMPLATE);
      expect(r.notice.code).toBe("ALL_FAILED");
      expect(r.notice.message).toMatch(/built-in template/i);
    }
    expect(h.logs.every((l) => !l.success)).toBe(true);
  });

  it("with no provider configured returns the template and the 'Configure an AI provider' notice", async () => {
    const h = harness([], {});
    const r = await runCapability(base, h.deps);
    expect(r.source).toBe("template");
    if (r.source === "template") {
      expect(r.notice.code).toBe("NOT_CONFIGURED");
      expect(r.notice.message).toMatch(/Configure an AI provider/);
    }
    expect(h.logs).toHaveLength(0);
  });
});

describe("monthly caps", () => {
  it("skips a provider whose cost cap is reached and uses the fallback", async () => {
    const a = fakeProvider("OPENAI", ok(1));
    const b = fakeProvider("ANTHROPIC", ok(2));
    const h = harness([target("OPENAI", { monthlyCapUsd: 10 }), target("ANTHROPIC")], {
      OPENAI: a.provider,
      ANTHROPIC: b.provider,
    });
    h.used.OPENAI = { costUsd: 10, tokens: 0 };
    const r = await runCapability(base, h.deps);
    expect(a.calls).toHaveLength(0);
    expect(r).toMatchObject({ providerId: "ANTHROPIC", fallbackUsed: true });
    expect(h.logs[0]).toMatchObject({ providerId: "OPENAI", success: false });
    expect(h.logs[0].errorMessage).toMatch(/cost cap/);
  });

  it("falls back to the template when the only provider is over its token cap", async () => {
    const a = fakeProvider("OPENAI", ok(1));
    const h = harness([target("OPENAI", { monthlyTokenCap: 1000 })], { OPENAI: a.provider });
    h.used.OPENAI = { costUsd: 0, tokens: 1000 };
    expect((await runCapability(base, h.deps)).source).toBe("template");
    expect(a.calls).toHaveLength(0);
  });

  it("capExceeded and computeCostUsd are exact", () => {
    expect(capExceeded({ costUsd: 9.99, tokens: 0 }, { monthlyCapUsd: 10 })).toBeNull();
    expect(capExceeded({ costUsd: 10, tokens: 0 }, { monthlyCapUsd: 10 })).toBe("cost");
    expect(capExceeded({ costUsd: 0, tokens: 5 }, { monthlyTokenCap: 5 })).toBe("tokens");
    expect(capExceeded({ costUsd: 999, tokens: 999 }, {})).toBeNull();
    expect(
      computeCostUsd(
        { inputTokens: 2_000_000, outputTokens: 1_000_000 },
        { inputCostPerM: 3, outputCostPerM: 15 }
      )
    ).toBe(21);
    expect(computeCostUsd({ inputTokens: 1, outputTokens: 1 }, null)).toBeNull();
  });
});

describe("per-generation override", () => {
  it("is ignored unless the Org Admin permits it", async () => {
    const o = fakeProvider("OLLAMA", ok(8));
    const a = fakeProvider("OPENAI", ok(1));
    const denied = harness([target("OPENAI")], { OPENAI: a.provider, OLLAMA: o.provider }, false);
    await runCapability(
      { ...base, override: { providerId: "OLLAMA", model: "pick" } },
      denied.deps
    );
    expect(o.calls).toHaveLength(0);
    const allowed = harness([target("OPENAI")], { OPENAI: a.provider, OLLAMA: o.provider }, true);
    const r = await runCapability(
      { ...base, override: { providerId: "OLLAMA", model: "pick" } },
      allowed.deps
    );
    expect(r).toMatchObject({ providerId: "OLLAMA", model: "pick" });
  });
});

describe("cancellation and timeouts", () => {
  it("a caller abort stops the run without falling back", async () => {
    const ctrl = new AbortController();
    const a = fakeProvider("OPENAI", async () => {
      ctrl.abort(new Error("user cancelled"));
      throw new Error("aborted");
    });
    const b = fakeProvider("ANTHROPIC", ok(1));
    const h = harness([target("OPENAI"), target("ANTHROPIC")], {
      OPENAI: a.provider,
      ANTHROPIC: b.provider,
    });
    await expect(runCapability({ ...base, signal: ctrl.signal }, h.deps)).rejects.toThrow();
    expect(b.calls).toHaveLength(0);
  });

  it("aborts a hung provider after its timeout and falls back", async () => {
    const hung = fakeProvider(
      "OPENAI",
      (req) =>
        new Promise((_res, rej) =>
          req.signal?.addEventListener("abort", () => rej(new Error("The operation timed out")))
        )
    );
    const b = fakeProvider("ANTHROPIC", ok(6));
    const h = harness([target("OPENAI", { timeoutMs: 30 }), target("ANTHROPIC")], {
      OPENAI: hung.provider,
      ANTHROPIC: b.provider,
    });
    const r = await runCapability(base, h.deps);
    expect(r).toMatchObject({ providerId: "ANTHROPIC" });
    expect(h.logs[0].errorMessage).toMatch(/timeout/i);
  });
});

describe("rate limiting", () => {
  beforeEach(() => resetRateLimits());
  it("limits per user and per org independently", async () => {
    const lim = { perUserPerMin: 2, perOrgPerMin: 3 };
    await enforceRateLimit("o", "u1", lim, 0);
    await enforceRateLimit("o", "u1", lim, 1);
    await expect(enforceRateLimit("o", "u1", lim, 2)).rejects.toThrow(RateLimitError);
    await enforceRateLimit("o", "u2", lim, 3); // org: 3rd call
    await expect(enforceRateLimit("o", "u3", lim, 4)).rejects.toThrow(/org/);
    await enforceRateLimit("other-org", "u1", lim, 5); // another org is unaffected
  });
  it("a rejected call does not consume the other budget, and windows reset", async () => {
    const lim = { perUserPerMin: 1, perOrgPerMin: 2 };
    await enforceRateLimit("o", "u1", lim, 0);
    await expect(enforceRateLimit("o", "u1", lim, 1)).rejects.toThrow(RateLimitError);
    await enforceRateLimit("o", "u2", lim, 2); // org count is 2, not 3
    await expect(enforceRateLimit("o", "u3", lim, 3)).rejects.toThrow(/org/);
    await enforceRateLimit("o", "u1", lim, 61_000); // new window
  });
  it("callers are unchanged when a different store (e.g. Redis) is installed", async () => {
    const calls: string[] = [];
    const inner = new InMemoryRateLimitStore();
    const spy: RateLimitStore = {
      get: (k, n) => (calls.push(`get ${k}`), inner.get(k, n)),
      increment: (k, w, n) => (calls.push(`inc ${k}`), inner.increment(k, w, n)),
      reset: () => inner.reset(),
    };
    setRateLimitStore(spy);
    try {
      const lim = { perUserPerMin: 1, perOrgPerMin: 5 };
      await enforceRateLimit("o", "u", lim, 0);
      await expect(enforceRateLimit("o", "u", lim, 1)).rejects.toThrow(RateLimitError);
      expect(calls).toContain("inc u:o:u");
      expect(calls).toContain("inc o:o");
    } finally {
      setRateLimitStore(new InMemoryRateLimitStore());
    }
  });
  it("reports a sensible retry-after", async () => {
    const lim = { perUserPerMin: 1, perOrgPerMin: 9 };
    await enforceRateLimit("o", "u", lim, 0);
    try {
      await enforceRateLimit("o", "u", lim, 10_000);
    } catch (e) {
      expect((e as RateLimitError).retryAfterSec).toBe(50);
    }
  });
});
