import "server-only";
import { RateLimitError } from "./errors";

/**
 * Fixed-window, in-memory limiter. Good for a single Node process (the
 * default Docker deployment). If you scale to several instances, swap
 * `store` for a shared backend (e.g. Redis) behind the same function.
 */
interface Bucket {
  count: number;
  resetAt: number;
}
const store = new Map<string, Bucket>();

export interface Limits {
  perUserPerMin: number;
  perOrgPerMin: number;
}

export const DEFAULT_LIMITS: Limits = {
  perUserPerMin: Number(process.env.AI_RATE_LIMIT_USER_PER_MIN ?? 10),
  perOrgPerMin: Number(process.env.AI_RATE_LIMIT_ORG_PER_MIN ?? 60),
};

function hit(key: string, limit: number, now: number): number | null {
  const b = store.get(key);
  if (!b || b.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + 60_000 });
    return null;
  }
  if (b.count >= limit) return Math.ceil((b.resetAt - now) / 1000);
  b.count += 1;
  return null;
}

/** Throws RateLimitError when the user or the org is over its per-minute budget. */
export function enforceRateLimit(
  organizationId: string,
  userId: string | null | undefined,
  limits: Limits = DEFAULT_LIMITS,
  now = Date.now()
): void {
  // Check both before counting either, so a rejected call doesn't burn the other budget.
  const userKey = userId ? `u:${organizationId}:${userId}` : null;
  const orgKey = `o:${organizationId}`;
  const userBucket = userKey ? store.get(userKey) : undefined;
  const orgBucket = store.get(orgKey);
  if (
    userKey &&
    userBucket &&
    userBucket.resetAt > now &&
    userBucket.count >= limits.perUserPerMin
  ) {
    throw new RateLimitError("user", Math.ceil((userBucket.resetAt - now) / 1000));
  }
  if (orgBucket && orgBucket.resetAt > now && orgBucket.count >= limits.perOrgPerMin) {
    throw new RateLimitError("org", Math.ceil((orgBucket.resetAt - now) / 1000));
  }
  if (userKey) hit(userKey, limits.perUserPerMin, now);
  hit(orgKey, limits.perOrgPerMin, now);
}

export function resetRateLimits() {
  store.clear();
}
