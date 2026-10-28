import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A fake AI backend speaking the OpenAI, Anthropic and Gemini wire protocols.
 * It lets the contract tests drive the REAL SDK-based adapters over real HTTP
 * without any API key. Each protocol replies with `state.answer` (JSON text) or
 * an error when `state.failWith` is set.
 */
/** Loosely-typed request body: this is a test double for several wire protocols. */
export type FakeBody = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface FakeState {
  /** JSON-serialisable value the "model" answers with. */
  answer: unknown;
  /** Sequence of raw text answers, consumed first (to simulate invalid output). */
  rawAnswers: string[];
  failWith?: {
    status: number;
    message: string;
    /** Extra response headers, e.g. Retry-After. */
    headers?: Record<string, string>;
    /** Fail only the first N requests, then behave normally. Omit to fail forever. */
    times?: number;
  };
  /** If set, requests carrying response_format get this 400 (simulates no native JSON support). */
  rejectResponseFormat?: boolean;
  requests: {
    path: string;
    headers: Record<string, string | string[] | undefined>;
    body: FakeBody;
  }[];
}

export function newState(): FakeState {
  return { answer: {}, rawAnswers: [], requests: [] };
}

function readBody(req: IncomingMessage): Promise<FakeBody> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function nextText(state: FakeState): string {
  return state.rawAnswers.length ? state.rawAnswers.shift()! : JSON.stringify(state.answer);
}

export async function startFakeAI(
  state: FakeState
): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const path = url.pathname;
    const body = req.method === "POST" ? await readBody(req) : {};
    state.requests.push({ path, headers: req.headers, body });

    if (state.failWith) {
      const f = state.failWith;
      if (f.times !== undefined && --f.times <= 0) state.failWith = undefined;
      return send(
        res,
        f.status,
        {
          error: { message: f.message, type: "error", code: "error" },
          message: f.message,
        },
        f.headers
      );
    }

    // ---- OpenAI-compatible (OpenAI, Azure, OpenRouter, Ollama) ----
    if (path.endsWith("/models") && !path.includes("/v1beta")) {
      if (req.headers["anthropic-version"]) {
        return send(res, 200, {
          data: [
            {
              id: "fake-model-one",
              display_name: "Fake model one",
              type: "model",
              created_at: "2025-01-01T00:00:00Z",
            },
          ],
          has_more: false,
          first_id: "fake-model-one",
          last_id: "fake-model-one",
        });
      }
      return send(res, 200, {
        object: "list",
        data: [
          { id: "zeta-model", object: "model", created: 1, owned_by: "x" },
          { id: "alpha-model", object: "model", created: 1, owned_by: "x" },
        ],
      });
    }
    if (path.endsWith("/chat/completions")) {
      if (state.rejectResponseFormat && body.response_format?.type === "json_schema") {
        return send(res, 400, {
          error: {
            message: "response_format json_schema is not supported",
            type: "invalid_request_error",
          },
        });
      }
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (const part of ["Hel", "lo"]) {
          res.write(
            `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta: { content: part }, finish_reason: null }] })}\n\n`
          );
        }
        res.write(
          `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "m", choices: [], usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 } })}\n\n`
        );
        res.write("data: [DONE]\n\n");
        return res.end();
      }
      return send(res, 200, {
        id: "c1",
        object: "chat.completion",
        created: 1,
        model: body.model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: nextText(state) },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 11, completion_tokens: 5, total_tokens: 16 },
      });
    }

    // ---- Anthropic ----
    if (path.endsWith("/v1/messages")) {
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const ev = (name: string, data: unknown) =>
          res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
        ev("message_start", {
          type: "message_start",
          message: {
            id: "m",
            type: "message",
            role: "assistant",
            model: body.model,
            content: [],
            stop_reason: null,
            usage: { input_tokens: 7, output_tokens: 0 },
          },
        });
        ev("content_block_start", {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        });
        for (const part of ["Hel", "lo"])
          ev("content_block_delta", {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: part },
          });
        ev("content_block_stop", { type: "content_block_stop", index: 0 });
        ev("message_delta", {
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { output_tokens: 2 },
        });
        ev("message_stop", { type: "message_stop" });
        return res.end();
      }
      let input: unknown;
      try {
        input = JSON.parse(nextText(state));
      } catch {
        input = "not-json";
      }
      const wrapped =
        body.tools?.[0]?.input_schema?.properties?.result &&
        body.tools[0].input_schema.required?.[0] === "result";
      return send(res, 200, {
        id: "m1",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [
          {
            type: "tool_use",
            id: "tu1",
            name: body.tools?.[0]?.name ?? "submit_result",
            input: wrapped ? { result: input } : input,
          },
        ],
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: { input_tokens: 13, output_tokens: 6 },
      });
    }

    // ---- Gemini ----
    if (path.includes("/v1beta/models") && !path.includes(":")) {
      return send(res, 200, {
        models: [
          {
            name: "models/gem-a",
            displayName: "Gem A",
            inputTokenLimit: 1000,
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/embed-x",
            displayName: "Embed",
            supportedGenerationMethods: ["embedContent"],
          },
        ],
      });
    }
    if (path.includes(":generateContent")) {
      return send(res, 200, {
        candidates: [
          {
            content: { role: "model", parts: [{ text: nextText(state) }] },
            finishReason: "STOP",
            index: 0,
          },
        ],
        usageMetadata: { promptTokenCount: 17, candidatesTokenCount: 8, totalTokenCount: 25 },
      });
    }
    if (path.includes(":streamGenerateContent")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const part of ["Hel", "lo"]) {
        res.write(
          `data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: part }] }, index: 0 }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2 } })}\n\n`
        );
      }
      return res.end();
    }

    send(res, 404, { error: { message: `fake server: no route for ${path}` } });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
