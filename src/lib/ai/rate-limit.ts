import "server-only";
import { RateLimitError } from "./errors";

/**
 * Fixed-window rate limiting behind a storage interface.
 *
 * V1 runs as a single Node process, so the default store is in memory. To scale
 * out, implement `RateLimitStore` on a shared backend (e.g. Redis, using INCR +
 * PEXPIRE) and install it once at startup with `setRateLimitStore()`. Callers
 * only use `enforceRateLimit()`, which is already async, so nothing else changes.
 */
export interface RateLimitWindow {
  count: number;
  /** Epoch ms when the window ends. */
  resetAt: number;
}

export interface RateLimitStore {
  /** Current window for a key, or null when there is none (or it has expired). */
  get(key: string, now: number): Promise<RateLimitWindow | null>;
  /** Count one hit, opening a new window of `windowMs` if there is no live one. */
  increment(key: string, windowMs: number, now: number): Promise<void>;
  /** Test helper: forget everything. Optional for shared stores. */
  reset?(): Promise<void> | void;
}

export class InMemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, RateLimitWindow>();

  async get(key: string, now: number) {
    const b = this.buckets.get(key);
    return b && b.resetAt > now ? { ...b } : null;
  }

  async increment(key: string, windowMs: number, now: number) {
    const b = this.buckets.get(key);
    if (!b || b.resetAt <= now) this.buckets.set(key, { count: 1, resetAt: now + windowMs });
    else b.count += 1;
  }

  reset() {
    this.buckets.clear();
  }
}

let store: RateLimitStore = new InMemoryRateLimitStore();

/** Install a different backend (e.g. Redis) for multi-instance deployments. */
export function setRateLimitStore(next: RateLimitStore) {
  store = next;
}

export interface Limits {
  perUserPerMin: number;
  perOrgPerMin: number;
}

export const DEFAULT_LIMITS: Limits = {
  perUserPerMin: Number(process.env.AI_RATE_LIMIT_USER_PER_MIN ?? 10),
  perOrgPerMin: Number(process.env.AI_RATE_LIMIT_ORG_PER_MIN ?? 60),
};

const WINDOW_MS = 60_000;

/** Throws RateLimitError when the user or the org is over its per-minute budget. */
export async function enforceRateLimit(
  organizationId: string,
  userId: string | null | undefined,
  limits: Limits = DEFAULT_LIMITS,
  now = Date.now()
): Promise<void> {
  // Check both before counting either, so a rejected call doesn't burn the other budget.
  const userKey = userId ? `u:${organizationId}:${userId}` : null;
  const orgKey = `o:${organizationId}`;
  const [userWindow, orgWindow] = await Promise.all([
    userKey ? store.get(userKey, now) : null,
    store.get(orgKey, now),
  ]);
  if (userWindow && userWindow.count >= limits.perUserPerMin)
    throw new RateLimitError("user", Math.ceil((userWindow.resetAt - now) / 1000));
  if (orgWindow && orgWindow.count >= limits.perOrgPerMin)
    throw new RateLimitError("org", Math.ceil((orgWindow.resetAt - now) / 1000));
  if (userKey) await store.increment(userKey, WINDOW_MS, now);
  await store.increment(orgKey, WINDOW_MS, now);
}

export function resetRateLimits() {
  void store.reset?.();
}
