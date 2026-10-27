import type { ProviderId } from "./types";

export type ProviderErrorKind =
  "auth" | "rate_limit" | "timeout" | "bad_request" | "server" | "network" | "unknown";

/** A provider call failed. Messages are scrubbed of credentials before construction. */
export class ProviderError extends Error {
  constructor(
    public readonly providerId: ProviderId,
    public readonly kind: ProviderErrorKind,
    message: string,
    public readonly status?: number
  ) {
    super(message);
    this.name = "ProviderError";
  }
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
  status?: number;
  statusCode?: number;
  name?: string;
  code?: string;
  message?: string;
  $metadata?: { httpStatusCode?: number };
  cause?: { code?: string };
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
  if (status === 429) return new ProviderError(providerId, "rate_limit", msg, status);
  if (status && status >= 500) return new ProviderError(providerId, "server", msg, status);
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
