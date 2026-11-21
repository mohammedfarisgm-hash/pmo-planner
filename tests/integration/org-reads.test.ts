import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { getDefaultCurrency } from "@/server/org-settings";
import { getAiPolicy } from "@/server/ai-admin";
import { ForbiddenError } from "@/lib/auth/permissions";

/**
 * The organization settings the pages used to read straight from the database (the new-project form and Step 1 read the
 * default currency, the AI providers page whether project managers may choose a provider) now come from services. Each
 * reads the actor's OWN organization, and the AI policy is for an Org Admin, like the rest of that page's services.
 */
const tag = `orgreads${Date.now()}`;
let A: Actor;
let B: Actor;
let pmA: Actor;
const orgs: string[] = [];

beforeAll(async () => {
  const mk = async (label: string) => {
    const { organization, user } = await signupOrganization({
      name: label,
      email: `${label}-${tag}@example.test`,
      password: "password123",
      organizationName: `${label} ${tag}`,
    });
    orgs.push(organization.id);
    return { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" } as Actor;
  };
  A = await mk("ora");
  B = await mk("orb");
  // Two organizations that differ in both settings, so reading the wrong one shows.
  await prisma.organization.update({
    where: { id: A.organizationId },
    data: { defaultCurrency: "SAR", aiAllowPmOverride: false },
  });
  await prisma.organization.update({
    where: { id: B.organizationId },
    data: { defaultCurrency: "EUR", aiAllowPmOverride: true },
  });
  const { user } = await createOrgUser(A, {
    name: "pm",
    email: `pm-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  pmA = { userId: user.id, organizationId: A.organizationId, role: "PROJECT_MANAGER" };
});

afterAll(async () => {
  for (const id of orgs) await prisma.organization.delete({ where: { id } }).catch(() => {});
  await prisma.$disconnect();
});

describe("getDefaultCurrency", () => {
  it("is the actor's own organization's currency", async () => {
    expect(await getDefaultCurrency(A)).toBe("SAR");
    expect(await getDefaultCurrency(B)).toBe("EUR");
  });

  it("is open to anyone in the organization who can start a project", async () => {
    expect(await getDefaultCurrency(pmA)).toBe("SAR");
  });
});

describe("getAiPolicy", () => {
  it("is the actor's own organization's policy", async () => {
    expect(await getAiPolicy(A)).toEqual({ allowPmOverride: false });
    expect(await getAiPolicy(B)).toEqual({ allowPmOverride: true });
  });

  it("is refused to someone who does not manage the AI settings", async () => {
    await expect(getAiPolicy(pmA)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
