import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake } from "@/server/wizard";
import { cleanTestLeftovers, demoStatus } from "@/lib/demo/data";

// The clean-up of test leftovers deletes only "E2E ..." projects of the named organization.
const tag = `dd${Date.now()}`;
const ORG = `Demo-like org ${tag}`;
const OTHER = `Other org ${tag}`;
const orgIds: string[] = [];
let a: Actor;
let b: Actor;

const intake = (name: string) => ({
  name,
  description: "A small project used to check the demo-data clean-up.",
  type: "EVENT_CONFERENCE" as const,
  currency: "USD" as const,
  scale: "SMALL" as const,
  pmPosition: "Project Manager" as const,
});

beforeAll(async () => {
  const mk = async (organizationName: string, n: string) => {
    const { organization, user } = await signupOrganization({
      name: n,
      email: `${n}-${tag}@example.test`,
      password: "password123",
      organizationName,
    });
    orgIds.push(organization.id);
    return { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" } as Actor;
  };
  a = await mk(ORG, "dda");
  b = await mk(OTHER, "ddb");
  for (const [actor, names] of [
    [
      a,
      [
        `E2E leftover one ${tag}`,
        `E2E leftover two ${tag}`,
        `Real project ${tag}`,
        `My E2E project ${tag}`,
      ],
    ],
    [b, [`E2E belongs to another org ${tag}`]],
  ] as const)
    for (const n of names) await createProjectFromIntake(actor, intake(n));
}, 120_000);

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

describe("cleaning test leftovers", () => {
  it("status marks the leftovers and nothing else", async () => {
    const s = await demoStatus(prisma, ORG);
    expect(s.organizationFound).toBe(true);
    expect(
      s.projects
        .filter((p) => p.testLeftover)
        .map((p) => p.name)
        .sort()
    ).toEqual([`E2E leftover one ${tag}`, `E2E leftover two ${tag}`]);
    expect(s.projects).toHaveLength(4);
  });

  it("without apply it lists and deletes nothing", async () => {
    const r = await cleanTestLeftovers(prisma, { apply: false, orgName: ORG });
    expect(r.found).toHaveLength(2);
    expect(r.deleted).toBe(0);
    expect((await demoStatus(prisma, ORG)).projects).toHaveLength(4);
  });

  it("with apply it deletes the leftovers of that organization only", async () => {
    const r = await cleanTestLeftovers(prisma, { apply: true, orgName: ORG });
    expect(r.deleted).toBe(2);
    const names = (await demoStatus(prisma, ORG)).projects.map((p) => p.name).sort();
    expect(names).toEqual([`My E2E project ${tag}`, `Real project ${tag}`]);
    // another organization's "E2E ..." project is not touched
    expect((await demoStatus(prisma, OTHER)).projects.map((p) => p.name)).toEqual([
      `E2E belongs to another org ${tag}`,
    ]);
    // a second run finds nothing
    expect(await cleanTestLeftovers(prisma, { apply: true, orgName: ORG })).toEqual({
      found: [],
      deleted: 0,
    });
  });

  it("an organization that does not exist is reported, not created or deleted", async () => {
    const s = await demoStatus(prisma, `No such org ${tag}`);
    expect(s.organizationFound).toBe(false);
    expect(
      await cleanTestLeftovers(prisma, { apply: true, orgName: `No such org ${tag}` })
    ).toEqual({
      found: [],
      deleted: 0,
    });
  });
});
