import "server-only";
import { clientAddress, throttleKey } from "@/lib/auth/login-throttle";
import { checkLoginAllowed, recordLoginAttempt } from "@/server/login-throttle";
import { verifyCredentials, type SessionIdentity } from "@/server/accounts";

/**
 * A sign-in refused by the rate limit or the lockout. A plain error, so this module does not need Auth.js: `auth.ts` turns it
 * into the Auth.js error whose `code` is `locked_<seconds to wait>` (what the login action reads).
 */
export class LoginLocked extends Error {
  constructor(public readonly retryAfterMs: number) {
    super("Too many failed sign-in attempts");
    this.name = "LoginLocked";
  }
}

/**
 * The password sign-in, with the rate limit and the lockout. Auth.js's `authorize` calls this, and `authorize` is the one place
 * every password sign-in passes through (the login form, and a direct POST to the credentials endpoint alike), so this is
 * where the limit lives. Refused BEFORE the password is looked at (a refused attempt is not recorded, so waiting is not
 * extended by trying); the outcome of every other attempt is recorded.
 */
export async function authorizeCredentials(
  raw: Partial<Record<string, unknown>> | undefined,
  headers: { get(name: string): string | null } | null | undefined
): Promise<SessionIdentity | null> {
  const email = throttleKey(String(raw?.email ?? ""));
  const ip = clientAddress(headers);
  const gate = await checkLoginAllowed(email, ip);
  if (!gate.allowed) throw new LoginLocked(gate.retryAfterMs);
  const identity = await verifyCredentials(email, String(raw?.password ?? ""));
  await recordLoginAttempt(email, ip, !!identity);
  return identity;
}
