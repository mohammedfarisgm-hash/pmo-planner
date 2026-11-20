import { PROVIDER_FAILURES } from "@/lib/screen-sentences";
import type { ProviderId } from "./types";

export type ProviderErrorKind =
  "auth" | "rate_limit" | "timeout" | "bad_request" | "server" | "network" | "unknown";

/** A provider call failed. Messages are scrubbed of credentials before construction. */
export class ProviderError extends Error {
  constructor(
    public readonly providerId: ProviderId,
    public readonly kind: ProviderErrorKind,
    message: string,
    public readonly status?: number,
    /** How long the provider asked us to wait before retrying (Retry-After), if it said. */
    public readonly retryAfterMs?: number
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/**
 * What a failed connection test says: what failed and what to check, then the provider's own words as received (one
 * sentence per kind, `PROVIDER_FAILURES`; a screen says it again in the reader's language). Every adapter's
 * `testConnection` words a failure with this.
 */
export function failureSentence(err: ProviderError): string {
  return PROVIDER_FAILURES[err.kind].replace("{details}", () => err.message);
}

/** The model answered, but the answer failed JSON parsing or Zod validation. */
export class AIValidationError extends Error {
  constructor(
    message: string,
    public readonly raw: string
  ) {
    super(message);
    this.name = "AIValidationError";
  }
}

/**
 * The AI configuration is not acceptable (a test-only switch outside test mode). It is thrown from `resolveChain`, before
 * any provider is tried, and nothing catches it: `runCapability` does NOT turn it into the built-in template, so a
 * server started with the switch fails loudly on the first AI call instead of quietly running without AI.
 */
export class AIConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AIConfigError";
  }
}

export class RateLimitError extends Error {
  constructor(
    public readonly scope: "user" | "org",
    public readonly retryAfterSec: number
  ) {
    super(`AI rate limit reached for this ${scope}. Try again in ${retryAfterSec}s.`);
    this.name = "RateLimitError";
  }
}

export function scrub(message: string, secrets: (string | undefined)[]): string {
  let out = message;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join("[REDACTED]");
  }
  return out;
}

interface ErrLike {
  headers?: unknown;
  response?: { headers?: unknown };
  status?: number;
  statusCode?: number;
  name?: string;
  code?: string;
  message?: string;
  $metadata?: { httpStatusCode?: number };
  cause?: { code?: string };
}

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const h = headers as { get?: (n: string) => string | null } & Record<string, unknown>;
  if (typeof h.get === "function") return h.get(name) ?? undefined;
  const hit = Object.keys(h).find((k) => k.toLowerCase() === name);
  const v = hit ? h[hit] : undefined;
  return typeof v === "string" ? v : undefined;
}

/**
 * How long the provider asked us to wait, in ms. Reads the Retry-After header
 * (seconds or an HTTP date), retry-after-ms, and Google's RetryInfo
 * ("retryDelay": "13s") from the error body. Undefined when nothing was said.
 */
export function parseRetryAfterMs(e: unknown, message = "", now = Date.now()): number | undefined {
  const err = (e ?? {}) as ErrLike;
  const headers = err.headers ?? err.response?.headers;
  const ms = Number(headerValue(headers, "retry-after-ms"));
  if (Number.isFinite(ms) && ms >= 0 && headerValue(headers, "retry-after-ms") !== undefined)
    return ms;
  const ra = headerValue(headers, "retry-after");
  if (ra !== undefined && ra.trim() !== "") {
    const secs = Number(ra);
    if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
    const date = Date.parse(ra);
    if (!Number.isNaN(date)) return Math.max(0, date - now);
  }
  // Quotes may be backslash-escaped when the body was embedded in another JSON string.
  const m = /\\?"retryDelay\\?"\s*:\s*\\?"(\d+(?:\.\d+)?)s\\?"/.exec(message);
  return m ? Math.round(Number(m[1]) * 1000) : undefined;
}

/** Maps any SDK/network error to a ProviderError, scrubbing secrets from the message. */
export function classifyError(
  providerId: ProviderId,
  e: unknown,
  secrets: (string | undefined)[] = []
): ProviderError {
  if (e instanceof ProviderError) return e;
  const err = (e ?? {}) as ErrLike;
  const status = err.status ?? err.statusCode ?? err.$metadata?.httpStatusCode;
  const name = err.name ?? "";
  const code = err.code ?? err.cause?.code ?? "";
  const msg = scrub(err.message ?? String(e), secrets);
  if (/abort|timeout/i.test(name) || /timed? ?out/i.test(msg)) {
    return new ProviderError(providerId, "timeout", msg, status);
  }
  if (status === 401 || status === 403) return new ProviderError(providerId, "auth", msg, status);
  const retryAfterMs = parseRetryAfterMs(e, msg);
  if (status === 429) return new ProviderError(providerId, "rate_limit", msg, status, retryAfterMs);
  if (status && status >= 500)
    return new ProviderError(providerId, "server", msg, status, retryAfterMs);
  if (status && status >= 400) return new ProviderError(providerId, "bad_request", msg, status);
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|fetch failed|connection/i.test(code + msg)) {
    return new ProviderError(providerId, "network", msg);
  }
  if (/Throttl/i.test(name)) return new ProviderError(providerId, "rate_limit", msg, status);
  if (/AccessDenied|UnrecognizedClient|InvalidSignature/i.test(name)) {
    return new ProviderError(providerId, "auth", msg, status);
  }
  if (/Validation/i.test(name)) return new ProviderError(providerId, "bad_request", msg, status);
  return new ProviderError(providerId, "unknown", msg, status);
}
