import "server-only";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { assertOrgPermission, ForbiddenError } from "@/lib/auth/permissions";
import type { Actor } from "@/server/accounts";
import {
  LOGIN_ATTEMPT_RETENTION_MS,
  LOGIN_LIMITS,
  assessLogin,
  assessThrottle,
  throttleKey,
  type AttemptAt,
  type LoginGate,
} from "@/lib/auth/login-throttle";

/**
 * The sign-in rate limit and lockout, on the database (so it survives a restart and holds across several instances).
 * The rules are in `src/lib/auth/login-throttle.ts`; this reads the recent attempts, applies them, and records new ones.
 * Called from Auth.js's `authorize`, the one place every password sign-in passes through (the form and a direct POST to the
 * credentials endpoint alike).
 */

const asAttempts = (rows: { createdAt: Date; success: boolean }[]): AttemptAt[] =>
  rows.map((r) => ({ at: r.createdAt.getTime(), success: r.success }));

/** May this email, from this address, try a password now? Reads only; refuse BEFORE the password is looked at. */
export async function checkLoginAllowed(
  email: string,
  ip: string,
  now = Date.now()
): Promise<LoginGate> {
  const since = new Date(
    now - Math.max(LOGIN_LIMITS.account.windowMs, LOGIN_LIMITS.address.windowMs)
  );
  const [forEmail, forAddress] = await Promise.all([
    prisma.loginAttempt.findMany({
      where: { email: throttleKey(email), createdAt: { gt: since } },
      select: { createdAt: true, success: true },
    }),
    prisma.loginAttempt.findMany({
      where: { ip, createdAt: { gt: since }, success: false },
      select: { createdAt: true, success: true },
    }),
  ]);
  return assessLogin({ forEmail: asAttempts(forEmail), forAddress: asAttempts(forAddress) }, now);
}

/** Records the outcome of a password check, and forgets attempts older than a day. */
export async function recordLoginAttempt(email: string, ip: string, success: boolean) {
  await prisma.loginAttempt.create({ data: { email: throttleKey(email), ip, success } });
  await prisma.loginAttempt.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - LOGIN_ATTEMPT_RETENTION_MS) } },
  });
}

/** When each of these emails can sign in again, for those that are locked now (the users screen). */
export async function lockedUntil(
  emails: readonly string[],
  now = Date.now()
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (emails.length === 0) return out;
  const keys = emails.map(throttleKey);
  const rows = await prisma.loginAttempt.findMany({
    where: {
      email: { in: keys },
      createdAt: { gt: new Date(now - LOGIN_LIMITS.account.windowMs) },
    },
    select: { email: true, createdAt: true, success: true },
  });
  for (const key of new Set(keys)) {
    const r = assessThrottle(
      asAttempts(rows.filter((x) => x.email === key)),
      LOGIN_LIMITS.account,
      now,
      { resetOnSuccess: true }
    );
    if (r.blocked) out.set(key, now + r.retryAfterMs);
  }
  return out;
}

/**
 * An Org Admin lets a locked-out user of their own organization try again now: the failed attempts for that email are
 * removed. A user of another organization, or no user, is the same \`ForbiddenError\`. Audited.
 */
export async function unlockAccount(actor: Actor, userId: string) {
  assertOrgPermission(actor.role, "org:manage_users");
  const user = await prisma.user.findFirst({
    where: { id: userId, organizationId: actor.organizationId },
    select: { id: true, email: true },
  });
  if (!user) throw new ForbiddenError("User not found");
  const removed = await prisma.$transaction(async (tx) => {
    const r = await tx.loginAttempt.deleteMany({
      where: { email: throttleKey(user.email), success: false },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "AccountUnlock",
        entityId: user.id,
        action: "UPDATE",
        after: { failedAttemptsCleared: r.count },
      },
      tx
    );
    return r.count;
  });
  return { cleared: removed };
}
