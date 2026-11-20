import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createProvider } from "@/lib/ai/providers";
import type { LLMProvider, ProviderTarget } from "@/lib/ai/types";
import { AIValidationError, ProviderError } from "@/lib/ai/errors";
import { newState, startFakeAI, type FakeState } from "../../helpers/fake-ai-server";

const KEY = "sk-test-SECRET-0123456789";
const schema = z.object({
  title: z.string(),
  items: z.array(z.object({ name: z.string(), days: z.number() })),
  note: z.string().nullable(),
});
const good = { title: "Plan", items: [{ name: "Kickoff", days: 2 }], note: null };

let state: FakeState;
let url: string;
let close: () => Promise<void>;

beforeAll(async () => {
  state = newState();
  ({ url, close } = await startFakeAI(state));
});
afterAll(async () => close());
beforeEach(() => {
  state.answer = good;
  state.rawAnswers = [];
  state.failWith = undefined;
  state.rejectResponseFormat = false;
  state.requests.length = 0;
});

// Every adapter that can be pointed at the fake server over HTTP.
const targets: { name: string; make: () => ProviderTarget }[] = [
  {
    name: "OPENAI",
    make: () => ({ providerId: "OPENAI", credentials: { apiKey: KEY }, baseUrl: `${url}/v1` }),
  },
  {
    name: "AZURE_OPENAI",
    make: () => ({
      providerId: "AZURE_OPENAI",
      credentials: { apiKey: KEY },
      endpoint: url,
      deployment: "my-deployment",
      apiVersion: "2024-10-21",
    }),
  },
  {
    name: "OPENROUTER",
    make: () => ({ providerId: "OPENROUTER", credentials: { apiKey: KEY }, baseUrl: `${url}/v1` }),
  },
  { name: "OLLAMA", make: () => ({ providerId: "OLLAMA", credentials: {}, baseUrl: url }) },
  {
    name: "ANTHROPIC",
    make: () => ({ providerId: "ANTHROPIC", credentials: { apiKey: KEY }, baseUrl: url }),
  },
  {
    name: "GEMINI",
    make: () => ({ providerId: "GEMINI", credentials: { apiKey: KEY }, baseUrl: url }),
  },
  { name: "MOCK", make: () => ({ providerId: "MOCK", credentials: {} }) },
];

describe.each(targets)("LLMProvider contract: $name", ({ name, make }) => {
  const provider = (): LLMProvider => createProvider(make());
  const req = () => ({
    system: "You are a PMP.",
    messages: [{ role: "user" as const, content: "Plan it" }],
    schema,
    model: "any-configured-model",
  });

  it("declares capabilities", () => {
    const c = provider().capabilities;
    expect(typeof c.structuredOutput).toBe("boolean");
    expect(typeof c.streaming).toBe("boolean");
    expect(typeof c.promptCaching).toBe("boolean");
    expect(provider().id).toBe(make().providerId);
  });

  it("generateStructured returns schema-valid data and usage", async () => {
    const { data, usage } = await provider().generateStructured(req());
    expect(schema.safeParse(data).success).toBe(true);
    if (name !== "MOCK") expect(data).toEqual(good);
    expect(usage.inputTokens).toBeGreaterThan(0);
    expect(usage.outputTokens).toBeGreaterThan(0);
  });

  it("testConnection succeeds against a healthy backend", async () => {
    const r = await provider().testConnection();
    expect(r.ok).toBe(true);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("listModels returns models with string ids", async () => {
    const models = await provider().listModels();
    expect(models.length).toBeGreaterThan(0);
    expect(models.every((m) => typeof m.id === "string" && m.id.length > 0)).toBe(true);
  });

  it("stream yields text then done, with usage", async () => {
    const events = [];
    for await (const e of provider().stream({
      system: "s",
      messages: [{ role: "user", content: "hi" }],
      model: "any-configured-model",
    })) {
      events.push(e);
    }
    const text = events
      .filter((e) => e.type === "text")
      .map((e) => (e as { text: string }).text)
      .join("");
    expect(text.length).toBeGreaterThan(0);
    expect(events.at(-1)?.type).toBe("done");
  });

  if (name !== "MOCK") {
    it("sends the configured model id, never one of its own", async () => {
      await provider().generateStructured(req());
      const body = state.requests.find((r) => r.body?.model || r.path.includes("models/"))!;
      const sent = body.body?.model ?? body.path;
      expect(String(sent)).toContain(
        name === "AZURE_OPENAI" ? "any-configured-model" : "any-configured-model"
      );
    });

    it("surfaces invalid model output as AIValidationError (not a provider error)", async () => {
      state.rawAnswers = [JSON.stringify({ title: 5 }), JSON.stringify({ title: 5 })];
      await expect(provider().generateStructured(req())).rejects.toBeInstanceOf(AIValidationError);
    });

    it("tolerates code fences and prose around JSON where text is returned", async () => {
      if (name === "ANTHROPIC") return; // tool-use returns structured input, no text to fence
      state.rawAnswers = ["Sure!\n```json\n" + JSON.stringify(good) + "\n```"];
      const { data } = await provider().generateStructured(req());
      expect(data).toEqual(good);
    });

    // Ollama has no API key by design, so there is nothing to scrub.
    it.skipIf(name === "OLLAMA")(
      "maps 401 to an auth ProviderError with the API key scrubbed",
      async () => {
        state.failWith = { status: 401, message: `Incorrect API key provided: ${KEY}` };
        const err = await provider()
          .generateStructured(req())
          .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ProviderError);
        expect((err as ProviderError).kind).toBe("auth");
        expect((err as ProviderError).message).not.toContain(KEY);
      }
    );

    it("maps 429 to rate_limit and 500 to server", async () => {
      state.failWith = { status: 429, message: "slow down" };
      expect(
        (
          (await provider()
            .generateStructured(req())
            .catch((e) => e)) as ProviderError
        ).kind
      ).toBe("rate_limit");
      state.failWith = { status: 500, message: "boom" };
      expect(
        (
          (await provider()
            .generateStructured(req())
            .catch((e) => e)) as ProviderError
        ).kind
      ).toBe("server");
    });

    it.skipIf(name === "OLLAMA")(
      "testConnection reports failure with a scrubbed message instead of throwing",
      async () => {
        state.failWith = { status: 401, message: `bad key ${KEY}` };
        const r = await provider().testConnection();
        expect(r.ok).toBe(false);
        expect(r.error).not.toContain(KEY);
        // A plain sentence of what failed and what to check, then the provider's own words; never a code word in front
        // ("auth: ..."; a failed test read "network: Connection error." in the running application, slice B2).
        expect(r.error).toMatch(
          /^The provider refused the API key or credentials. .+ The provider said: /
        );
        expect(r.error).not.toMatch(
          /^(auth|rate_limit|timeout|bad_request|server|network|unknown):/
        );
      }
    );

    it.skipIf(name === "MOCK")(
      "a server nobody answers at is said plainly: what could not be reached, and what to check",
      async () => {
        // The same settings, pointed at a port nothing listens on.
        const t = JSON.parse(JSON.stringify(make()).split(url).join("http://127.0.0.1:9"));
        const r = await createProvider({ ...t, timeoutMs: 5_000 }).testConnection();
        expect(r.ok).toBe(false);
        expect(r.error).toMatch(
          /^Could not connect to the provider. Check the base URL or endpoint, and that the service is running. The provider said: /
        );
      }
    );

    it("never calls the network on construction", () => {
      state.requests.length = 0;
      provider();
      expect(state.requests).toHaveLength(0);
    });
  }
});

describe("native structured-output mechanisms", () => {
  it("OpenAI sends response_format json_schema", async () => {
    state.answer = good;
    await createProvider({
      providerId: "OPENAI",
      credentials: { apiKey: KEY },
      baseUrl: `${url}/v1`,
    }).generateStructured({
      system: "s",
      messages: [{ role: "user", content: "u" }],
      schema,
      model: "m",
    });
    const call = state.requests.find((r) => r.path.endsWith("/chat/completions"))!;
    expect(call.body.response_format.type).toBe("json_schema");
    expect(call.body.response_format.json_schema.schema.properties.title).toBeDefined();
    expect(call.body.max_completion_tokens ?? call.body.max_tokens).toBeUndefined();
  });

  it("Ollama / OpenAI-compatible uses JSON mode and embeds the schema in the prompt", async () => {
    await createProvider({
      providerId: "OLLAMA",
      credentials: {},
      baseUrl: url,
    }).generateStructured({
      system: "s",
      messages: [{ role: "user", content: "u" }],
      schema,
      model: "m",
    });
    const call = state.requests.find((r) => r.path.endsWith("/chat/completions"))!;
    expect(call.path).toBe("/v1/chat/completions");
    expect(call.body.response_format.type).toBe("json_object");
    expect(call.body.messages[0].content).toContain("JSON Schema");
  });

  it("falls back to strict JSON prompting when the backend rejects json_schema", async () => {
    state.rejectResponseFormat = true;
    const { data } = await createProvider({
      providerId: "OPENROUTER",
      credentials: { apiKey: KEY },
      baseUrl: `${url}/v1`,
    }).generateStructured({
      system: "s",
      messages: [{ role: "user", content: "u" }],
      schema,
      model: "m",
    });
    expect(data).toEqual(good);
    const calls = state.requests.filter((r) => r.path.endsWith("/chat/completions"));
    expect(calls).toHaveLength(2);
    expect(calls[1].body.response_format).toBeUndefined();
    expect(calls[1].body.messages[0].content).toContain("JSON Schema");
  });

  it("Anthropic forces a tool call and wraps non-object schemas", async () => {
    const arr = z.array(z.string());
    state.answer = ["a", "b"];
    const { data } = await createProvider({
      providerId: "ANTHROPIC",
      credentials: { apiKey: KEY },
      baseUrl: url,
    }).generateStructured({
      system: "s",
      messages: [{ role: "user", content: "u" }],
      schema: arr,
      model: "m",
    });
    expect(data).toEqual(["a", "b"]);
    const call = state.requests.find((r) => r.path.endsWith("/v1/messages"))!;
    expect(call.body.tool_choice).toEqual({ type: "tool", name: "submit_result" });
    expect(call.body.tools[0].input_schema.type).toBe("object");
    expect(String(call.headers["x-api-key"] ?? call.headers.authorization)).toContain(KEY);
  });

  it("Anthropic marks the system prompt cacheable only when asked", async () => {
    const p = createProvider({
      providerId: "ANTHROPIC",
      credentials: { apiKey: KEY },
      baseUrl: url,
    });
    const base = {
      system: "s",
      messages: [{ role: "user" as const, content: "u" }],
      schema,
      model: "m",
    };
    await p.generateStructured({ ...base, cacheSystem: true });
    await p.generateStructured({ ...base, cacheSystem: false });
    const calls = state.requests.filter((r) => r.path.endsWith("/v1/messages"));
    expect(calls[0].body.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(calls[1].body.system[0].cache_control).toBeUndefined();
    expect(p.capabilities.promptCaching).toBe(true);
  });

  it("Gemini sends responseMimeType and a JSON schema", async () => {
    await createProvider({
      providerId: "GEMINI",
      credentials: { apiKey: KEY },
      baseUrl: url,
    }).generateStructured({
      system: "s",
      messages: [{ role: "user", content: "u" }],
      schema,
      model: "gem-a",
    });
    const call = state.requests.find((r) => r.path.includes(":generateContent"))!;
    expect(call.body.generationConfig.responseMimeType).toBe("application/json");
    expect(call.body.generationConfig.responseJsonSchema.properties.items).toBeDefined();
  });

  it("Gemini listModels hides non-generative models and strips the models/ prefix", async () => {
    const models = await createProvider({
      providerId: "GEMINI",
      credentials: { apiKey: KEY },
      baseUrl: url,
    }).listModels();
    expect(models.map((m) => m.id)).toEqual(["gem-a"]);
  });

  it("OpenAI listModels is sorted", async () => {
    const models = await createProvider({
      providerId: "OPENAI",
      credentials: { apiKey: KEY },
      baseUrl: `${url}/v1`,
    }).listModels();
    expect(models.map((m) => m.id)).toEqual(["alpha-model", "zeta-model"]);
  });

  it("Azure uses the api-key header and deployment path", async () => {
    await createProvider({
      providerId: "AZURE_OPENAI",
      credentials: { apiKey: KEY },
      endpoint: url,
      deployment: "dep-1",
      apiVersion: "2024-10-21",
    }).generateStructured({
      system: "s",
      messages: [{ role: "user", content: "u" }],
      schema,
      model: "dep-1",
    });
    const call = state.requests.find((r) => r.path.endsWith("/chat/completions"))!;
    expect(call.path).toContain("/deployments/dep-1/");
    expect(call.headers["api-key"]).toBe(KEY);
  });

  it("requires endpoint for Azure, region for Bedrock, base URL for Ollama", () => {
    expect(() =>
      createProvider({ providerId: "AZURE_OPENAI", credentials: { apiKey: KEY } })
    ).toThrow(/endpoint/i);
    expect(() => createProvider({ providerId: "BEDROCK", credentials: {} })).toThrow(/region/i);
    expect(() => createProvider({ providerId: "OLLAMA", credentials: {} })).toThrow(/base url/i);
  });
});
