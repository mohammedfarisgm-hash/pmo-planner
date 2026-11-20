import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { signupOrganization, type Actor } from "@/server/accounts";

/**
 * The actions of the Users page (an Org Admin adds a user, changes a role). Found by using the application (Phase 10,
 * slice B):
 *  - an e-mail address that already has an account was refused without a word: the form just emptied;
 *  - a password shorter than 8 characters was thrown on, and the page failed with "A server error occurred";
 *  - taking the role from the last Org Admin was refused without a word;
 *  - a user that WAS added was not confirmed either.
 * Every outcome now goes back to the page as `?saved=` or `?error=` with a sentence the page shows in the reader's language.
 */
let actor: Actor;
class Redirected extends Error {
  constructor(readonly url: string) {
    super(`redirect to ${url}`);
  }
}
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({ requireActor: async () => actor }));

const tag = `upa${Date.now()}${process.pid}`;
const orgIds: string[] = [];
let other: Actor;

async function mk(label: string): Promise<Actor> {
  const { organization, user } = await signupOrganization({
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    organizationName: `${label} ${tag}`,
  });
  orgIds.push(organization.id);
  return { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
}

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

/** Where an action sent the person, and with what: `{ saved }` or `{ error }`. */
async function outcome(run: () => Promise<void>): Promise<{ saved?: string; error?: string }> {
  try {
    await run();
  } catch (e) {
    if (!(e instanceof Redirected)) throw e;
    const url = new URL(e.url, "http://app.test");
    expect(url.pathname).toBe("/admin/users");
    return Object.fromEntries(url.searchParams.entries());
  }
  throw new Error("the action answered nothing: the person would see no result");
}

const usersOf = (organizationId: string) =>
  prisma.user.findMany({ where: { organizationId }, select: { email: true } });

beforeAll(async () => {
  actor = await mk("upaa");
  other = await mk("upab");
});

afterAll(async () => {
  for (const id of orgIds) await prisma.organization.delete({ where: { id } }).catch(() => {});
  await prisma.$disconnect();
});

describe("adding a user on the Users page", () => {
  const person = (over: Record<string, string> = {}) =>
    form({
      name: "New Person",
      email: `new-${tag}@example.test`,
      password: "long-enough-1",
      role: "TEAM_MEMBER",
      ...over,
    });

  it("an e-mail address that already has an account is refused WITH a reason, here or in another organization", async () => {
    const { createUserAction } = await import("@/app/(app)/admin/users/actions");
    const mine = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
    const theirs = await prisma.user.findUniqueOrThrow({ where: { id: other.userId } });
    for (const email of [mine.email, theirs.email, theirs.email.toUpperCase()]) {
      expect(await outcome(() => createUserAction(person({ email }))), email).toEqual({
        error: "An account with this email already exists",
      });
    }
    expect(await usersOf(actor.organizationId)).toHaveLength(1);
  });

  it("a password shorter than 8 characters is refused with a sentence about the password, not thrown as a server error", async () => {
    const { createUserAction } = await import("@/app/(app)/admin/users/actions");
    expect(await outcome(() => createUserAction(person({ password: "short" })))).toEqual({
      error: "The password needs at least 8 characters.",
    });
    expect(await outcome(() => createUserAction(person({ password: "" })))).toEqual({
      error: "The password needs at least 8 characters.",
    });
    expect(await usersOf(actor.organizationId)).toHaveLength(1);
  });

  it("each other field that is refused says which field it is", async () => {
    const { createUserAction } = await import("@/app/(app)/admin/users/actions");
    expect(await outcome(() => createUserAction(person({ name: "   " })))).toEqual({
      error: "Enter the person's name.",
    });
    expect(await outcome(() => createUserAction(person({ email: "not-an-address" })))).toEqual({
      error: "Enter a valid email address.",
    });
    expect(await outcome(() => createUserAction(person({ role: "OWNER_OF_EVERYTHING" })))).toEqual({
      error: "Choose a role.",
    });
    expect(await usersOf(actor.organizationId)).toHaveLength(1);
  });

  it("a user that is added is confirmed, and is there", async () => {
    const { createUserAction } = await import("@/app/(app)/admin/users/actions");
    expect(await outcome(() => createUserAction(person()))).toEqual({ saved: "User added." });
    const users = await usersOf(actor.organizationId);
    expect(users.map((u) => u.email)).toContain(`new-${tag}@example.test`);
    // and a second time the same address is taken
    expect(await outcome(() => createUserAction(person()))).toEqual({
      error: "An account with this email already exists",
    });
    expect(await usersOf(actor.organizationId)).toHaveLength(2);
  });

  it("someone who is not an Org Admin is told so, and nothing is added", async () => {
    const { createUserAction } = await import("@/app/(app)/admin/users/actions");
    const admin = actor;
    actor = { ...admin, role: "PROJECT_MANAGER" };
    try {
      const said = await outcome(() =>
        createUserAction(person({ email: `pm-made-${tag}@example.test` }))
      );
      // The page itself is "not found" for them; a request sent straight to the action gets the service's refusal.
      expect(said).toEqual({ error: "Missing org:manage_users" });
    } finally {
      actor = admin;
    }
    expect(await usersOf(actor.organizationId)).toHaveLength(2);
  });
});

describe("changing a role on the Users page", () => {
  const roleOf = async (userId: string) =>
    (await prisma.membership.findFirstOrThrow({ where: { userId } })).role;

  it("the last Org Admin cannot lose the role, and is told why", async () => {
    const { changeRoleAction } = await import("@/app/(app)/admin/users/actions");
    expect(
      await outcome(() => changeRoleAction(form({ userId: actor.userId, role: "PROJECT_MANAGER" })))
    ).toEqual({ error: "An organization needs at least one Org Admin" });
    expect(await roleOf(actor.userId)).toBe("ORG_ADMIN");
  });

  it("a user of another organization is not found, and is not changed", async () => {
    const { changeRoleAction } = await import("@/app/(app)/admin/users/actions");
    expect(
      await outcome(() => changeRoleAction(form({ userId: other.userId, role: "VIEWER" })))
    ).toEqual({ error: "User not found in this organization" });
    expect(await roleOf(other.userId)).toBe("ORG_ADMIN");
  });

  it("a role that is changed is confirmed, and is changed", async () => {
    const { changeRoleAction } = await import("@/app/(app)/admin/users/actions");
    const added = await prisma.user.findUniqueOrThrow({
      where: { email: `new-${tag}@example.test` },
    });
    expect(
      await outcome(() => changeRoleAction(form({ userId: added.id, role: "PROJECT_MANAGER" })))
    ).toEqual({ saved: "Role changed." });
    expect(await roleOf(added.id)).toBe("PROJECT_MANAGER");
  });
});
