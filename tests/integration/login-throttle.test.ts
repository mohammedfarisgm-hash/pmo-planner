import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { LoginLocked, authorizeCredentials } from "@/server/sign-in";
import {
  checkLoginAllowed,
  lockedUntil,
  recordLoginAttempt,
  unlockAccount,
} from "@/server/login-throttle";
import { ForbiddenError } from "@/lib/auth/permissions";
import { LOGIN_LIMITS } from "@/lib/auth/login-throttle";

// The sign-in rate limit and lockout on the real path (authorizeCredentials is what Auth.js's authorize calls) and the real
// database: five wrong passwords lock the account, a name nobody has locks the same way, a success clears it, an address that
// tries many accounts is stopped, and an Org Admin can unlock a user of their own organization and only theirs.
const tag = `lt${Date.now()}`;
const orgIds: string[] = [];
const PASSWORD = "correct-horse-1";
let admin: Actor;
let adminB: Actor;
let member: Actor;
let memberEmail = "";
let adminEmail = "";
let n = 0;
const headers = (ip: string) => ({ get: (k: string) => (k === "x-forwarded-for" ? ip : null) });
const ip = () => `198.51.100.${(++n % 250) + 1}`; // a fresh address for each test, so the address rule stays out of the way
const mins = (m: number) => new Date(Date.now() - m * 60_000);

async function wrong(email: string, from: string, times: number) {
  for (let i = 0; i < times; i++)
    expect(
      await authorizeCredentials({ email, password: "wrong-password" }, headers(from))
    ).toBeNull();
}
async function lockedCode(email: string, password: string, from: string): Promise<string | null> {
  try {
    await authorizeCredentials({ email, password }, headers(from));
    return null;
  } catch (e) {
    if (e instanceof LoginLocked) return `locked_${Math.ceil(e.retryAfterMs / 1000)}`;
    throw e;
  }
}

beforeAll(async () => {
  const a = await signupOrganization({
    name: "ltadmin",
    email: `ltadmin-${tag}@example.test`,
    password: PASSWORD,
    organizationName: `lt ${tag}`,
  });
  orgIds.push(a.organization.id);
  admin = { userId: a.user.id, organizationId: a.organization.id, role: "ORG_ADMIN" };
  adminEmail = a.user.email;
  const b = await signupOrganization({
    name: "ltadminb",
    email: `ltadminb-${tag}@example.test`,
    password: PASSWORD,
    organizationName: `ltb ${tag}`,
  });
  orgIds.push(b.organization.id);
  adminB = { userId: b.user.id, organizationId: b.organization.id, role: "ORG_ADMIN" };
  const m = await createOrgUser(admin, {
    name: "ltmember",
    email: `ltmember-${tag}@example.test`,
    password: PASSWORD,
    role: "TEAM_MEMBER",
  });
  member = { userId: m.user.id, organizationId: admin.organizationId, role: "TEAM_MEMBER" };
  memberEmail = m.user.email;
});

afterAll(async () => {
  await prisma.loginAttempt.deleteMany({ where: { email: { contains: tag } } });
  for (const id of orgIds) await prisma.organization.delete({ where: { id } }).catch(() => {});
  await prisma.$disconnect();
});

describe("the account lockout", () => {
  it("lets a correct password in and records it", async () => {
    const id = await authorizeCredentials(
      { email: memberEmail, password: PASSWORD },
      headers(ip())
    );
    expect(id?.email).toBe(memberEmail);
  });

  it("four wrong passwords change nothing; the fifth locks, and then even the right password is refused", async () => {
    const email = `lock1-${tag}@example.test`;
    const from = ip();
    await wrong(email, from, 4);
    expect(await lockedCode(email, "x", from)).toBeNull(); // the fifth is still a plain wrong password
    // ... and it was recorded: now locked
    const code = await lockedCode(email, PASSWORD, from);
    expect(code).toMatch(/^locked_\d+$/);
    const seconds = Number(code!.slice("locked_".length));
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBeLessThanOrEqual(LOGIN_LIMITS.account.lockMs / 1000);
  });

  it("locks a real account the same way, and the right password does not help until the lock runs out", async () => {
    const from = ip();
    await wrong(memberEmail, from, 5);
    expect(await lockedCode(memberEmail, PASSWORD, from)).toMatch(/^locked_\d+$/);
    // Another address does not get past it: the lock is on the account.
    expect(await lockedCode(memberEmail, PASSWORD, ip())).toMatch(/^locked_\d+$/);
    // Time passes: the failures go back 16 minutes.
    await prisma.loginAttempt.updateMany({
      where: { email: memberEmail },
      data: { createdAt: mins(16) },
    });
    expect(
      (await authorizeCredentials({ email: memberEmail, password: PASSWORD }, headers(ip())))?.email
    ).toBe(memberEmail);
  });

  it("a name nobody has locks exactly like a real one (nothing to learn about who has an account)", async () => {
    const ghost = `nobody-${tag}@example.test`;
    const real = `real-${tag}@example.test`;
    await createOrgUser(admin, { name: "r", email: real, password: PASSWORD, role: "TEAM_MEMBER" });
    const a = ip();
    const b = ip();
    await wrong(ghost, a, 5);
    await wrong(real, b, 5);
    const ghostCode = await lockedCode(ghost, "whatever", a);
    const realCode = await lockedCode(real, "whatever", b);
    expect(ghostCode).toMatch(/^locked_\d+$/);
    expect(realCode).toMatch(/^locked_\d+$/);
    expect(Math.abs(Number(ghostCode!.slice(7)) - Number(realCode!.slice(7)))).toBeLessThanOrEqual(
      2
    );
    // The case it was typed in makes no difference either.
    expect(await lockedCode(ghost.toUpperCase(), "whatever", ip())).toMatch(/^locked_\d+$/);
  });

  it("a success clears the failures before it", async () => {
    const from = ip();
    await wrong(memberEmail, from, 4);
    expect(
      (await authorizeCredentials({ email: memberEmail, password: PASSWORD }, headers(from)))?.email
    ).toBe(memberEmail);
    await wrong(memberEmail, from, 4);
    expect(await lockedCode(memberEmail, PASSWORD, from)).toBeNull(); // 4 since the success: not locked
  });

  it("another account is not affected, and a refused attempt is not recorded (waiting is not extended by trying)", async () => {
    const email = `lock2-${tag}@example.test`;
    const from = ip();
    await wrong(email, from, 5);
    const before = await prisma.loginAttempt.count({ where: { email } });
    for (let i = 0; i < 4; i++) expect(await lockedCode(email, "again", from)).not.toBeNull();
    expect(await prisma.loginAttempt.count({ where: { email } })).toBe(before);
    expect(await lockedCode(adminEmail, PASSWORD, from)).toBeNull(); // someone else, same address
  });
});

describe("the address limit", () => {
  it("thirty failures from one address, over any accounts, block that address; another address is free", async () => {
    const from = ip();
    for (let i = 0; i < LOGIN_LIMITS.address.max; i++)
      await prisma.loginAttempt.create({
        data: { email: `spray${i}-${tag}@example.test`, ip: from, success: false },
      });
    // A real account with the right password, from the blocked address: refused.
    expect(await lockedCode(adminEmail, PASSWORD, from)).toMatch(/^locked_\d+$/);
    // The same account from another address: fine.
    expect(
      (await authorizeCredentials({ email: adminEmail, password: PASSWORD }, headers(ip())))?.email
    ).toBe(adminEmail);
    expect((await checkLoginAllowed(adminEmail, from)).reason).toBe("address");
  });
});

describe("an Org Admin unlocks a user of their own organization, and only theirs", () => {
  it("shows who is locked, clears the failures, audits it, and the user can sign in again", async () => {
    const from = ip();
    await wrong(memberEmail, from, 5);
    expect(await lockedCode(memberEmail, PASSWORD, from)).not.toBeNull();
    expect([...(await lockedUntil([memberEmail, adminEmail])).keys()]).toEqual([memberEmail]);

    const r = await unlockAccount(admin, member.userId);
    expect(r.cleared).toBeGreaterThanOrEqual(5);
    expect((await lockedUntil([memberEmail])).size).toBe(0);
    expect(
      (await authorizeCredentials({ email: memberEmail, password: PASSWORD }, headers(from)))?.email
    ).toBe(memberEmail);
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: "AccountUnlock", entityId: member.userId },
    });
    expect(audit?.organizationId).toBe(admin.organizationId);
    expect(audit?.userId).toBe(admin.userId);
  });

  it("not another organization's Admin, not a team member, and a missing user looks the same", async () => {
    const from = ip();
    await wrong(memberEmail, from, 5);
    const messages: string[] = [];
    for (const who of [adminB]) {
      await unlockAccount(who, member.userId).catch((e) => {
        expect(e).toBeInstanceOf(ForbiddenError);
        messages.push(e.message);
      });
    }
    await unlockAccount(adminB, "no-such-user").catch((e) => messages.push(e.message));
    expect(messages).toEqual(["User not found", "User not found"]);
    await expect(unlockAccount(member, member.userId)).rejects.toThrow(/org:manage_users/);
    expect((await lockedUntil([memberEmail])).size).toBe(1); // still locked
    await unlockAccount(admin, member.userId); // clean up for the next test
  });
});

describe("what is kept", () => {
  it("attempts older than a day are forgotten the next time one is recorded", async () => {
    const email = `old-${tag}@example.test`;
    await prisma.loginAttempt.create({
      data: {
        email,
        ip: "203.0.113.9",
        success: false,
        createdAt: new Date(Date.now() - 25 * 3_600_000),
      },
    });
    await recordLoginAttempt(`fresh-${tag}@example.test`, "203.0.113.9", false);
    expect(await prisma.loginAttempt.count({ where: { email } })).toBe(0);
  });
});
