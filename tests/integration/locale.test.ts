import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { signupOrganization, type Actor } from "@/server/accounts";
import { LocaleError, setOrgDefaultLocale, setUserLocale } from "@/server/locale";
import { ForbiddenError } from "@/lib/auth/permissions";

// Language preferences: a person changes only their OWN language, the organization default is the Org Admin's alone and
// stays inside the organization, and both are audited.
const tag = `lc${Date.now()}`;
let a: Actor;
let b: Actor;
const orgIds: string[] = [];

beforeAll(async () => {
  const mk = async (n: string) => {
    const { organization, user } = await signupOrganization({
      name: n,
      email: `${n}-${tag}@example.test`,
      password: "password123",
      organizationName: `${n} ${tag}`,
    });
    orgIds.push(organization.id);
    return { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" } as Actor;
  };
  a = await mk("lca");
  b = await mk("lcb");
}, 60_000);

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

const userLocale = async (id: string) =>
  (await prisma.user.findUniqueOrThrow({ where: { id } })).locale;
const orgLocale = async (id: string) =>
  (await prisma.organization.findUniqueOrThrow({ where: { id } })).defaultLocale;

describe("a person's own language", () => {
  it("starts unset (follows the organization) and can be set and cleared", async () => {
    expect(await userLocale(a.userId)).toBeNull();
    await setUserLocale(a, "ar");
    expect(await userLocale(a.userId)).toBe("ar");
    await setUserLocale(a, null);
    expect(await userLocale(a.userId)).toBeNull();
  });

  it("changes only the actor's own row, never another person's", async () => {
    await setUserLocale(a, "ar");
    expect(await userLocale(b.userId)).toBeNull();
    await setUserLocale(a, null);
  });

  it("refuses a language that does not exist", async () => {
    await expect(setUserLocale(a, "fr")).rejects.toBeInstanceOf(LocaleError);
    await expect(setUserLocale(a, "")).rejects.toBeInstanceOf(LocaleError);
    expect(await userLocale(a.userId)).toBeNull();
  });

  it("is audited with before and after", async () => {
    await setUserLocale(a, "ar");
    const row = await prisma.auditLog.findFirst({
      where: { organizationId: a.organizationId, entityType: "User", entityId: a.userId },
      orderBy: { createdAt: "desc" },
    });
    expect(row?.after).toMatchObject({ locale: "ar" });
    expect(row?.before).toMatchObject({ locale: null });
    await setUserLocale(a, null);
  });
});

describe("the organization's default language", () => {
  it("is English until an Org Admin changes it", async () => {
    expect(await orgLocale(a.organizationId)).toBe("en");
    await setOrgDefaultLocale(a, "ar");
    expect(await orgLocale(a.organizationId)).toBe("ar");
    await setOrgDefaultLocale(a, "en");
  });

  it("stays inside the organization: another organization keeps its own", async () => {
    await setOrgDefaultLocale(a, "ar");
    expect(await orgLocale(b.organizationId)).toBe("en");
    await setOrgDefaultLocale(a, "en");
  });

  it("is refused to anyone who is not an Org Admin", async () => {
    for (const role of ["PROJECT_MANAGER", "TEAM_MEMBER", "VIEWER"] as const)
      await expect(setOrgDefaultLocale({ ...a, role }, "ar")).rejects.toBeInstanceOf(
        ForbiddenError
      );
    expect(await orgLocale(a.organizationId)).toBe("en");
  });

  it("refuses a language that does not exist, and is audited", async () => {
    await expect(setOrgDefaultLocale(a, "fr")).rejects.toBeInstanceOf(LocaleError);
    await setOrgDefaultLocale(a, "ar");
    const row = await prisma.auditLog.findFirst({
      where: { organizationId: a.organizationId, entityType: "Organization" },
      orderBy: { createdAt: "desc" },
    });
    expect(row?.after).toMatchObject({ defaultLocale: "ar" });
    await setOrgDefaultLocale(a, "en");
  });
});
