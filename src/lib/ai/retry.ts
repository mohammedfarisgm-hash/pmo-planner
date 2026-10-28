import { ProviderError } from "./errors";

/**
 * Retry of TRANSIENT provider failures (HTTP 429 and 503) with exponential
 * backoff. This is separate from, and not counted against, the orchestrator's
 * validation retries: a busy or throttled provider says nothing about the
 * quality of the model's output.
 *
 * Configurable through environment variables (read on every call):
 *   AI_RETRY_MAX            retries after the first try (default 3, 0 disables)
 *   AI_RETRY_BASE_DELAY_MS  first backoff step, doubled each retry (default 1000)
 *   AI_RETRY_MAX_DELAY_MS   longest single wait; a provider asking for more
 *                           than this is not waited for (default 30000)
 */
export interface RetryConfig {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY: RetryConfig = { maxRetries: 3, baseDelayMs: 1000, maxDelayMs: 30_000 };

function intFromEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

export function retryConfigFromEnv(
  env: Record<string, string | undefined> = process.env
): RetryConfig {
  return {
    maxRetries: intFromEnv(env.AI_RETRY_MAX, DEFAULT_RETRY.maxRetries, 0, 10),
    baseDelayMs: intFromEnv(env.AI_RETRY_BASE_DELAY_MS, DEFAULT_RETRY.baseDelayMs, 0, 600_000),
    maxDelayMs: intFromEnv(env.AI_RETRY_MAX_DELAY_MS, DEFAULT_RETRY.maxDelayMs, 0, 3_600_000),
  };
}

/** 429 (throttled) and 503 (overloaded) are worth waiting out; everything else is not. */
export function isTransient(e: unknown): e is ProviderError {
  return (
    e instanceof ProviderError &&
    (e.status === 429 || e.status === 503 || (e.kind === "rate_limit" && e.status === undefined))
  );
}

/**
 * Wait before retry number `retryIndex` (0 for the first retry), or null when
 * the provider asked for longer than we are willing to wait.
 * The wait is at least Retry-After; otherwise exponential with +/-20% jitter.
 */
export function backoffMs(
  retryIndex: number,
  cfg: RetryConfig,
  retryAfterMs?: number,
  random: () => number = Math.random
): number | null {
  if (retryAfterMs !== undefined && retryAfterMs > cfg.maxDelayMs) return null;
  const exp = Math.min(cfg.maxDelayMs, cfg.baseDelayMs * 2 ** retryIndex);
  const jittered = exp * (0.8 + 0.4 * random());
  return Math.round(Math.min(cfg.maxDelayMs, Math.max(jittered, retryAfterMs ?? 0)));
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("aborted"));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface RetryOptions extends Partial<RetryConfig> {
  signal?: AbortSignal;
  /** Called before each wait, e.g. to tell the user the provider is busy. */
  onRetry?: (info: { retry: number; waitMs: number; error: ProviderError }) => void;
  /** Injected in tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
}

/**
 * Runs `fn`; on a transient ProviderError waits and runs it again, up to
 * `maxRetries` times. Any other error, or the last transient one, is thrown.
 */
export async function withTransientRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {}
): Promise<T> {
  const cfg = { ...retryConfigFromEnv(), ...stripUndefined(opts) };
  const sleep = opts.sleep ?? abortableSleep;
  for (let retry = 0; ; retry++) {
    try {
      return await fn();
    } catch (e) {
      if (!isTransient(e) || retry >= cfg.maxRetries) throw e;
      const waitMs = backoffMs(retry, cfg, e.retryAfterMs, opts.random);
      if (waitMs === null) throw e; // asked to wait longer than we are willing to
      opts.onRetry?.({ retry: retry + 1, waitMs, error: e });
      await sleep(waitMs, opts.signal);
    }
  }
}

function stripUndefined(o: RetryOptions): Partial<RetryConfig> {
  const out: Partial<RetryConfig> = {};
  if (o.maxRetries !== undefined) out.maxRetries = o.maxRetries;
  if (o.baseDelayMs !== undefined) out.baseDelayMs = o.baseDelayMs;
  if (o.maxDelayMs !== undefined) out.maxDelayMs = o.maxDelayMs;
  return out;
}
