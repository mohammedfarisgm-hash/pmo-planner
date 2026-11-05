/**
 * The sign-in rate limit and lockout. Pure: the rules, with "now" and the attempts passed in.
 *
 * Two rules, both over the last `windowMs`:
 * - ACCOUNT (the primary one): after `max` failed passwords for an email, that email cannot sign in until `lockMs` after
 *   the newest failure. A successful sign-in clears the account's failures. The key is the email AS TYPED, whether or not
 *   an account exists, so a lockout looks the same for a name nobody has: an attacker learns nothing about who is a user.
 * - ADDRESS (best effort): `max` failures from one address, for any emails, block that address for `lockMs`. This is what
 *   stops one machine trying many accounts. It is only as good as the address the server is given: behind a proxy that does
 *   not overwrite X-Forwarded-For the address can be faked, which is why the account rule is the one that protects accounts.
 *
 * Attempts made while blocked are not recorded (and are refused before the password is looked at), so waiting is not
 * extended by trying; a person who is locked out is not locked out longer by an attacker's retries, though an attacker CAN
 * keep an account locked by failing five times each 15 minutes: an Org Admin can unlock it (`unlockAccount`).
 */
export const LOGIN_LIMITS = {
  account: { max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
  address: { max: 30, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
} as const;

/** How long attempts are kept: long enough for any window, short enough not to be a log of who signs in when. */
export const LOGIN_ATTEMPT_RETENTION_MS = 24 * 60 * 60_000;

/**
 * An attempt stamped a little AHEAD of "now" is still an attempt: the stamp is made by the database (or its driver) and "now"
 * by this process, and a check made in the same millisecond as the last attempt can see it a hair in the future. Ignoring it
 * would let a fast next try slip past the lock. An attempt further ahead than this (a clock that really moved) is ignored.
 */
export const CLOCK_SKEW_MS = 5_000;

export interface AttemptAt {
  /** Milliseconds since the epoch. */
  at: number;
  success: boolean;
}

export interface ThrottleRule {
  max: number;
  windowMs: number;
  lockMs: number;
}

export interface ThrottleResult {
  blocked: boolean;
  /** Milliseconds until the block ends (0 when not blocked). */
  retryAfterMs: number;
  /** Failures counted against the rule right now. */
  failures: number;
}

/**
 * `resetOnSuccess`: a success ends the run of failures before it (the account rule). The address rule does not reset: a
 * machine that gets one password right between a thousand wrong ones is still stuffing.
 */
export function assessThrottle(
  attempts: readonly AttemptAt[],
  rule: ThrottleRule,
  now: number,
  opts: { resetOnSuccess: boolean }
): ThrottleResult {
  const recent = attempts.filter((a) => a.at > now - rule.windowMs && a.at <= now + CLOCK_SKEW_MS);
  let from = 0;
  if (opts.resetOnSuccess) {
    const lastSuccess = Math.max(-1, ...recent.filter((a) => a.success).map((a) => a.at));
    from = lastSuccess;
  }
  const failures = recent.filter((a) => !a.success && a.at > from);
  if (failures.length < rule.max)
    return { blocked: false, retryAfterMs: 0, failures: failures.length };
  const newest = Math.max(...failures.map((a) => a.at));
  const until = newest + rule.lockMs;
  return until > now
    ? // Never longer than the lock itself (an attempt stamped a little ahead of now must not add to it).
      { blocked: true, retryAfterMs: Math.min(until - now, rule.lockMs), failures: failures.length }
    : { blocked: false, retryAfterMs: 0, failures: failures.length };
}

export type BlockReason = "account" | "address";

export interface LoginGate {
  allowed: boolean;
  reason: BlockReason | null;
  retryAfterMs: number;
}

/** Both rules together: the longer wait wins, and the reason names the rule that set it. */
export function assessLogin(
  input: { forEmail: readonly AttemptAt[]; forAddress: readonly AttemptAt[] },
  now: number
): LoginGate {
  const account = assessThrottle(input.forEmail, LOGIN_LIMITS.account, now, {
    resetOnSuccess: true,
  });
  const address = assessThrottle(input.forAddress, LOGIN_LIMITS.address, now, {
    resetOnSuccess: false,
  });
  if (!account.blocked && !address.blocked) return { allowed: true, reason: null, retryAfterMs: 0 };
  return account.retryAfterMs >= address.retryAfterMs
    ? { allowed: false, reason: "account", retryAfterMs: account.retryAfterMs }
    : { allowed: false, reason: "address", retryAfterMs: address.retryAfterMs };
}

/** "Too many failed sign-in attempts. Try again in 12 minutes." (rounded UP: never tells someone to wait less than needed). */
export function lockedMessage(retryAfterMs: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60_000));
  return `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

/** The Auth.js error code of a refused sign-in: `locked_<seconds to wait>` (see `LoginLockedSignin` in auth.ts). */
export const lockedCode = (retryAfterMs: number): string =>
  `locked_${Math.ceil(retryAfterMs / 1000)}`;

/** The wait, in milliseconds, in a `locked_<seconds>` code; null for any other error code (a wrong password is just that). */
export function waitFromCode(code: unknown): number | null {
  const m = /^locked_(\d{1,6})$/.exec(String(code ?? ""));
  return m ? Number(m[1]) * 1000 : null;
}

/** The address of the caller from the request headers; "unknown" when there is none (one shared bucket). */
export function clientAddress(
  headers: { get(name: string): string | null } | null | undefined
): string {
  const forwarded = headers?.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = headers?.get("x-real-ip")?.trim();
  return (forwarded || real || "unknown").slice(0, 64);
}

/** The email as the throttle keys it: trimmed and lower-cased, bounded in length (it is user input). */
export const throttleKey = (email: string): string => email.trim().toLowerCase().slice(0, 254);
