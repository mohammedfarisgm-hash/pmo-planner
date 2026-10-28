import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AIValidationError,
  classifyError,
  parseRetryAfterMs,
  ProviderError,
} from "@/lib/ai/errors";
import {
  backoffMs,
  DEFAULT_RETRY,
  isTransient,
  retryConfigFromEnv,
  withTransientRetry,
} from "@/lib/ai/retry";
import {
  runCapability,
  MAX_VALIDATION_RETRIES,
  type Deps,
  type LogEntry,
} from "@/lib/ai/orchestrator";
import type { ResolvedTarget } from "@/lib/ai/config";
import { createProvider } from "@/lib/ai/providers";
import type { LLMProvider } from "@/lib/ai/types";
import { newState, startFakeAI } from "../../helpers/fake-ai-server";

const cfg = { maxRetries: 3, baseDelayMs: 1000, maxDelayMs: 30_000 };
const err = (status: number, retryAfterMs?: number, kind: "rate_limit" | "server" = "server") =>
  new ProviderError("OPENAI", kind, `http ${status}`, status, retryAfterMs);
const noJitter = () => 0.5; // jitter factor 1.0

describe("parseRetryAfterMs", () => {
  it("reads Retry-After in seconds (plain object and Headers)", () => {
    expect(parseRetryAfterMs({ headers: { "Retry-After": "7" } })).toBe(7000);
    expect(parseRetryAfterMs({ headers: new Headers({ "retry-after": "2.5" }) })).toBe(2500);
    expect(parseRetryAfterMs({ response: { headers: { "retry-after": "1" } } })).toBe(1000);
  });
  it("reads an HTTP date", () => {
    const now = Date.parse("2030-01-01T00:00:00Z");
    expect(
      parseRetryAfterMs({ headers: { "retry-after": "Tue, 01 Jan 2030 00:00:09 GMT" } }, "", now)
    ).toBe(9000);
    expect(
      parseRetryAfterMs({ headers: { "retry-after": "Mon, 31 Dec 2029 23:00:00 GMT" } }, "", now)
    ).toBe(0); // already in the past
  });
  it("prefers retry-after-ms", () => {
    expect(parseRetryAfterMs({ headers: { "retry-after-ms": "1500", "retry-after": "9" } })).toBe(
      1500
    );
  });
  it("reads Google's RetryInfo from the error body", () => {
    expect(parseRetryAfterMs({}, '{"error":{"details":[{"retryDelay": "13s"}]}}')).toBe(13_000);
    expect(parseRetryAfterMs({}, '"retryDelay":"0.5s"')).toBe(500);
  });
  it("is undefined when the provider said nothing, or said nonsense", () => {
    expect(parseRetryAfterMs({})).toBeUndefined();
    expect(parseRetryAfterMs({ headers: { "retry-after": "soon" } })).toBeUndefined();
    expect(parseRetryAfterMs(null)).toBeUndefined();
  });
  it("classifyError attaches it to 429 and 5xx, and not to a 400", () => {
    const h = { status: 429, message: "slow down", headers: { "retry-after": "4" } };
    expect(classifyError("OPENAI", h).retryAfterMs).toBe(4000);
    expect(classifyError("OPENAI", { ...h, status: 503 }).retryAfterMs).toBe(4000);
    expect(classifyError("OPENAI", { ...h, status: 400 }).retryAfterMs).toBeUndefined();
  });
});

describe("backoff", () => {
  it("doubles from the base: 1s, 2s, 4s (no jitter)", () => {
    expect([0, 1, 2].map((i) => backoffMs(i, cfg, undefined, noJitter))).toEqual([
      1000, 2000, 4000,
    ]);
  });
  it("never exceeds the maximum wait", () => {
    expect(backoffMs(10, cfg, undefined, noJitter)).toBe(30_000);
  });
  it("jitters by at most 20% either way", () => {
    expect(backoffMs(0, cfg, undefined, () => 0)).toBe(800);
    expect(backoffMs(0, cfg, undefined, () => 1)).toBe(1200);
  });
  it("waits at least Retry-After", () => {
    expect(backoffMs(0, cfg, 9000, noJitter)).toBe(9000);
    expect(backoffMs(3, cfg, 1000, noJitter)).toBe(8000); // backoff is already longer
  });
  it("gives up (null) when the provider asks for more than the maximum", () => {
    expect(backoffMs(0, cfg, 31_000, noJitter)).toBeNull();
  });
});

describe("isTransient: only 429 and 503", () => {
  it("is true for 429, 503 and a status-less throttle", () => {
    expect(isTransient(err(429, undefined, "rate_limit"))).toBe(true);
    expect(isTransient(err(503))).toBe(true);
    expect(isTransient(new ProviderError("BEDROCK", "rate_limit", "Throttling"))).toBe(true);
  });
  it("is false for everything else", () => {
    for (const s of [400, 401, 403, 404, 500, 502, 504]) expect(isTransient(err(s))).toBe(false);
    expect(isTransient(new ProviderError("OPENAI", "timeout", "t"))).toBe(false);
    expect(isTransient(new AIValidationError("bad", "{}"))).toBe(false);
    expect(isTransient(new Error("boom"))).toBe(false);
  });
});

describe("configuration from the environment", () => {
  it("defaults to 3 retries, 1s base, 30s cap", () => {
    expect(retryConfigFromEnv({})).toEqual(DEFAULT_RETRY);
    expect(DEFAULT_RETRY).toEqual({ maxRetries: 3, baseDelayMs: 1000, maxDelayMs: 30_000 });
  });
  it("reads AI_RETRY_MAX, AI_RETRY_BASE_DELAY_MS and AI_RETRY_MAX_DELAY_MS", () => {
    expect(
      retryConfigFromEnv({
        AI_RETRY_MAX: "6",
        AI_RETRY_BASE_DELAY_MS: "250",
        AI_RETRY_MAX_DELAY_MS: "5000",
      })
    ).toEqual({ maxRetries: 6, baseDelayMs: 250, maxDelayMs: 5000 });
  });
  it("0 disables retries; junk and out-of-range values fall back to the default", () => {
    expect(retryConfigFromEnv({ AI_RETRY_MAX: "0" }).maxRetries).toBe(0);
    for (const bad of ["x", "-1", "1.5", "99", ""])
      expect(retryConfigFromEnv({ AI_RETRY_MAX: bad }).maxRetries).toBe(3);
  });
});

describe("withTransientRetry", () => {
  const run = async (failures: Error[], opts = {}) => {
    const waits: number[] = [];
    let calls = 0;
    const p = withTransientRetry(
      async () => {
        const f = failures[calls++];
        if (f) throw f;
        return "done";
      },
      { ...cfg, random: noJitter, sleep: async (ms) => void waits.push(ms), ...opts }
    );
    return {
      result: await p.then(
        (v) => v,
        (e: unknown) => e
      ),
      waits,
      calls: () => calls,
    };
  };

  it("succeeds first time without waiting", async () => {
    const r = await run([]);
    expect(r.result).toBe("done");
    expect(r.waits).toEqual([]);
  });
  it("retries 429 and 503 with exponential waits, then succeeds", async () => {
    const r = await run([err(429, undefined, "rate_limit"), err(503), err(503)]);
    expect(r.result).toBe("done");
    expect(r.waits).toEqual([1000, 2000, 4000]);
    expect(r.calls()).toBe(4);
  });
  it("respects Retry-After", async () => {
    const r = await run([err(429, 12_000, "rate_limit")]);
    expect(r.waits).toEqual([12_000]);
  });
  it("stops after maxRetries and throws the last transient error", async () => {
    const r = await run([err(503), err(503), err(503), err(503), err(503)]);
    expect(r.result).toBeInstanceOf(ProviderError);
    expect(r.calls()).toBe(4); // 1 try + 3 retries
    expect(r.waits).toHaveLength(3);
  });
  it("maxRetries 0 means a single try", async () => {
    const r = await run([err(503)], { maxRetries: 0 });
    expect(r.calls()).toBe(1);
    expect(r.result).toBeInstanceOf(ProviderError);
  });
  it("does not retry 400, 401, 500 or validation errors", async () => {
    for (const e of [err(400), err(401), err(500), new AIValidationError("x", "{}")]) {
      const r = await run([e]);
      expect(r.calls()).toBe(1);
      expect(r.waits).toEqual([]);
    }
  });
  it("does not wait when the provider asks for longer than the maximum", async () => {
    const r = await run([err(429, 120_000, "rate_limit")]);
    expect(r.calls()).toBe(1);
    expect(r.waits).toEqual([]);
  });
  it("reports each wait through onRetry", async () => {
    const seen: number[] = [];
    await run([err(503), err(503)], { onRetry: (i: { retry: number }) => seen.push(i.retry) });
    expect(seen).toEqual([1, 2]);
  });
  it("a cancelled caller stops the wait", async () => {
    const ctrl = new AbortController();
    const p = withTransientRetry(
      async () => {
        throw err(503);
      },
      { ...cfg, baseDelayMs: 60_000, maxDelayMs: 60_000, signal: ctrl.signal }
    );
    setTimeout(() => ctrl.abort(new Error("cancelled")), 20);
    await expect(p).rejects.toThrow("cancelled");
  });
});

// ---- inside the orchestrator --------------------------------------------------------------
const schema = z.object({ n: z.number() });
const TEMPLATE = { n: -1 };
const target = (id: "OPENAI" | "ANTHROPIC"): ResolvedTarget => ({
  target: { providerId: id, credentials: {} },
  model: `${id}-m`,
  timeoutMs: 5000,
  source: "db",
});

function setup(behaviours: Record<string, (call: number) => Promise<unknown>>) {
  const calls: Record<string, number> = {};
  const logs: LogEntry[] = [];
  const waits: number[] = [];
  const providers = Object.fromEntries(
    Object.entries(behaviours).map(([id, fn]) => [
      id,
      {
        id,
        capabilities: { structuredOutput: true, streaming: false, promptCaching: false },
        generateStructured: async () => {
          calls[id] = (calls[id] ?? 0) + 1;
          return fn(calls[id]);
        },
      } as unknown as LLMProvider,
    ])
  );
  const deps: Deps = {
    resolveChain: async () => Object.keys(behaviours).map((id) => target(id as "OPENAI")),
    createProvider: (t) => providers[t.providerId],
    getUsage: async () => ({ costUsd: 0, tokens: 0 }),
    getPricing: async () => null,
    writeLog: async (e) => void logs.push(e),
    rateLimit: () => {},
    allowPmOverride: async () => false,
    retry: { ...cfg, random: noJitter, sleep: async (ms) => void waits.push(ms) },
  };
  return { deps, calls, logs, waits };
}
const good = async () => ({ data: { n: 5 }, usage: { inputTokens: 1, outputTokens: 1 } });
const base = {
  organizationId: "o",
  userId: "u",
  capability: "GENERATE_WBS" as const,
  promptVersion: "v1",
  system: "s",
  messages: [{ role: "user" as const, content: "go" }],
  schema,
  template: () => TEMPLATE,
};

describe("orchestrator: 429/503 are waited out, not treated as validation failures", () => {
  it("recovers from two 503s and a 429 on the SAME provider: AI result, no fallback, one success log", async () => {
    const s = setup({
      OPENAI: async (n) => {
        if (n === 1 || n === 2) throw err(503);
        if (n === 3) throw err(429, 3000, "rate_limit");
        return good();
      },
      ANTHROPIC: good,
    });
    const r = await runCapability(base, s.deps);
    expect(r).toMatchObject({ source: "ai", providerId: "OPENAI", fallbackUsed: false });
    expect(s.calls).toEqual({ OPENAI: 4 });
    expect(s.waits).toEqual([1000, 2000, 4000]);
    expect(s.logs).toHaveLength(1);
    expect(s.logs[0]).toMatchObject({ success: true, providerId: "OPENAI" });
  });

  it("transient retries do not use up the validation retries", async () => {
    // Allowed by design: MAX_VALIDATION_RETRIES+1 invalid answers could follow a 503 and still be retried.
    const s = setup({
      OPENAI: async (n) => {
        if (n === 1) throw err(503);
        if (n <= 1 + MAX_VALIDATION_RETRIES) throw new AIValidationError("n missing", "{}");
        return good();
      },
    });
    const r = await runCapability(base, s.deps);
    expect(r.source).toBe("ai");
    expect(s.calls.OPENAI).toBe(1 + MAX_VALIDATION_RETRIES + 1);
    // Only the invalid answers are logged as failures; the 503 is not.
    expect(s.logs.filter((l) => !l.success)).toHaveLength(MAX_VALIDATION_RETRIES);
    expect(s.logs.every((l) => !/503/.test(l.errorMessage ?? ""))).toBe(true);
  });

  it("a validation failure does not trigger transient waits", async () => {
    const s = setup({
      OPENAI: async (n) => {
        if (n === 1) throw new AIValidationError("bad", "{}");
        return good();
      },
    });
    await runCapability(base, s.deps);
    expect(s.waits).toEqual([]);
  });

  it("when 503 persists past the retry budget, the next provider is used", async () => {
    const s = setup({
      OPENAI: async () => {
        throw err(503);
      },
      ANTHROPIC: good,
    });
    const r = await runCapability(base, s.deps);
    expect(r).toMatchObject({ source: "ai", providerId: "ANTHROPIC", fallbackUsed: true });
    expect(s.calls.OPENAI).toBe(4); // 1 + 3 retries
    expect(s.waits).toHaveLength(3);
    expect(s.logs.find((l) => !l.success)?.errorMessage).toMatch(/server/);
  });

  it("a Retry-After beyond the maximum skips straight to the next provider", async () => {
    const s = setup({
      OPENAI: async () => {
        throw err(429, 600_000, "rate_limit");
      },
      ANTHROPIC: good,
    });
    const r = await runCapability(base, s.deps);
    expect(r).toMatchObject({ providerId: "ANTHROPIC", fallbackUsed: true });
    expect(s.calls.OPENAI).toBe(1);
    expect(s.waits).toEqual([]);
  });

  it("with every provider throttled forever it still ends in the template, after bounded waiting", async () => {
    const throttled = async () => {
      throw err(429, undefined, "rate_limit");
    };
    const s = setup({ OPENAI: throttled, ANTHROPIC: throttled });
    const r = await runCapability(base, s.deps);
    expect(r).toMatchObject({ source: "template", data: TEMPLATE });
    expect(s.calls).toEqual({ OPENAI: 4, ANTHROPIC: 4 });
  });

  it("400 and 401 are not retried", async () => {
    for (const status of [400, 401]) {
      const s = setup({
        OPENAI: async () => {
          throw err(status);
        },
      });
      const r = await runCapability(base, s.deps);
      expect(r.source).toBe("template");
      expect(s.calls.OPENAI).toBe(1);
    }
  });

  it("tells the user the provider is busy while waiting", async () => {
    const s = setup({
      OPENAI: async (n) => {
        if (n === 1) throw err(503);
        return good();
      },
    });
    const progress: string[] = [];
    await runCapability({ ...base, onProgress: (m) => progress.push(m) }, s.deps);
    expect(progress.some((m) => /busy, retrying in 1s/.test(m))).toBe(true);
  });
});

// ---- real SDKs over HTTP: do they surface Retry-After? -------------------------------------
describe("real adapters: 429 with Retry-After", () => {
  const state = newState();
  let url = "";
  let close: () => Promise<void>;
  beforeAll(async () => {
    const s = await startFakeAI(state);
    url = s.url;
    close = s.close;
  });
  afterAll(() => close());

  const req = () => ({
    system: "s",
    messages: [{ role: "user" as const, content: "x" }],
    schema,
    model: "m",
    // The SDKs retry 429/5xx on their own by default; turn that off here so we see the raw error.
  });

  for (const [name, make] of [
    [
      "OPENAI",
      () => ({
        providerId: "OPENAI" as const,
        credentials: { apiKey: "k-1234567" },
        baseUrl: `${url}/v1`,
      }),
    ],
    [
      "ANTHROPIC",
      () => ({
        providerId: "ANTHROPIC" as const,
        credentials: { apiKey: "k-1234567" },
        baseUrl: url,
      }),
    ],
  ] as const) {
    it(`${name}: the Retry-After header reaches ProviderError.retryAfterMs`, async () => {
      state.failWith = { status: 429, message: "slow down", headers: { "retry-after": "7" } };
      state.answer = { n: 1 };
      const e = await createProvider(make())
        .generateStructured(req())
        .then(
          () => null,
          (x: unknown) => x
        );
      state.failWith = undefined;
      expect(e).toBeInstanceOf(ProviderError);
      expect((e as ProviderError).kind).toBe("rate_limit");
      expect((e as ProviderError).retryAfterMs).toBe(7000);
    }, 60_000);
  }

  it("GEMINI: a 503 is classified as transient and Google's retryDelay is read from the body", async () => {
    state.failWith = {
      status: 503,
      message: 'overloaded {"retryDelay": "9s"}',
    };
    const e = await createProvider({
      providerId: "GEMINI",
      credentials: { apiKey: "k-1234567" },
      baseUrl: url,
    })
      .generateStructured(req())
      .then(
        () => null,
        (x: unknown) => x
      );
    state.failWith = undefined;
    expect(isTransient(e)).toBe(true);
    expect((e as ProviderError).retryAfterMs).toBe(9000);
  }, 60_000);
});
