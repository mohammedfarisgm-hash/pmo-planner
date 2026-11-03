import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan } from "@/server/wizard";
import { addMissingOwnerRoles, generateStakeholders } from "@/server/stakeholders";
import { generateCommsPlan, generateRaci, generateRiskRegister } from "@/server/governance";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { roleKey } from "@/lib/stakeholders/model";
import { PROJECT_TYPES } from "@/lib/plan/project-types";

// The plan, the risks and the register must speak with one voice: every owner role in a generated plan is a stakeholder
// in the register, under the register's name ("Marketing & Communications", not "Marketing Lead"), for every template.
const tag = `or${Date.now()}`;
const originalProvider = process.env.AI_DEFAULT_PROVIDER;
let orgId = "";
let pm: Actor;

beforeAll(async () => {
  process.env.AI_DEFAULT_PROVIDER = "none"; // the built-in templates answer
  const { organization, user } = await signupOrganization({
    name: "orpm",
    email: `orpm-${tag}@example.test`,
    password: "password123",
    organizationName: `or ${tag}`,
  });
  orgId = organization.id;
  pm = { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
});

afterAll(async () => {
  if (originalProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = originalProvider;
  await prisma.project.deleteMany({ where: { organizationId: orgId } });
  await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("every owner role is in the stakeholder register", () => {
  for (const type of PROJECT_TYPES)
    it(
      type,
      async () => {
        resetRateLimits();
        const id = (
          await createProjectFromIntake(pm, {
            name: `Owner roles ${type}`,
            description: "A project with a venue, a budget, suppliers, people and a date to meet.",
            type,
            currency: "USD",
            scale: "MEDIUM",
            pmPosition: "Project Manager",
          })
        ).id;
        await generatePlan(pm, id);
        await generateStakeholders(pm, id);
        await addMissingOwnerRoles(pm, id);
        await generateRaci(pm, id);
        await generateRiskRegister(pm, id);
        await generateCommsPlan(pm, id);

        const register = (await prisma.stakeholder.findMany({ where: { projectId: id } })).map(
          (s) => roleKey(s.name)
        );
        const owners = async () => {
          const [a, r, c] = await Promise.all([
            prisma.activity.findMany({ where: { projectId: id }, select: { ownerRole: true } }),
            prisma.risk.findMany({ where: { projectId: id }, select: { ownerRole: true } }),
            prisma.commPlanItem.findMany({ where: { projectId: id }, select: { ownerRole: true } }),
          ]);
          return {
            activities: a.map((x) => x.ownerRole),
            risks: r.map((x) => x.ownerRole),
            comms: c.map((x) => x.ownerRole),
          };
        };
        const o = await owners();
        for (const [what, list] of Object.entries(o)) {
          const missing = [
            ...new Set((list as (string | null)[]).filter((x): x is string => !!x?.trim())),
          ].filter((role) => !register.includes(roleKey(role)));
          expect(missing, `${type}: ${what} owner roles that are not in the register`).toEqual([]);
        }
        // And the plan really has owners (the check above is not vacuous).
        expect(o.activities.filter(Boolean).length).toBeGreaterThan(10);
        expect(o.risks.filter(Boolean).length).toBeGreaterThan(3);
      },
      120_000
    );

  it("the event template's owners are named like the register: Marketing & Communications, CFO / Finance, Sales", async () => {
    resetRateLimits();
    const id = (
      await createProjectFromIntake(pm, {
        name: "Owner roles names",
        description:
          "Two-day partner conference for 300 attendees with venue, agenda and registration.",
        type: "EVENT_CONFERENCE",
        currency: "USD",
        scale: "MEDIUM",
        pmPosition: "Project Manager",
      })
    ).id;
    await generatePlan(pm, id);
    // Before the register exists the plan has the template's own words.
    const before = new Set(
      (await prisma.activity.findMany({ where: { projectId: id } })).map((a) => a.ownerRole)
    );
    expect(before.has("Marketing Lead")).toBe(true);
    expect(before.has("Finance Partner")).toBe(true);
    await generateStakeholders(pm, id);
    await addMissingOwnerRoles(pm, id);
    await generateRiskRegister(pm, id);
    const after = new Set(
      (await prisma.activity.findMany({ where: { projectId: id } })).map((a) => a.ownerRole)
    );
    for (const gone of ["Marketing Lead", "Finance Partner", "Sales Lead"])
      expect(after.has(gone), gone).toBe(false);
    for (const now of ["Marketing & Communications", "CFO / Finance", "Sales"])
      expect(after.has(now), now).toBe(true);
    const riskOwners = new Set(
      (await prisma.risk.findMany({ where: { projectId: id } })).map((r) => r.ownerRole)
    );
    expect(riskOwners.has("Finance Partner")).toBe(false);
    expect(riskOwners.has("Marketing Lead")).toBe(false);
    // The change is audited.
    expect(
      await prisma.auditLog.count({ where: { entityType: "OwnerRoles", entityId: id } })
    ).toBeGreaterThan(0);
  }, 120_000);
});
