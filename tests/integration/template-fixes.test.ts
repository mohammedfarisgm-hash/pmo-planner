import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, loadPlan, savePlan } from "@/server/wizard";
import { addMissingOwnerRoles, generateStakeholders } from "@/server/stakeholders";
import {
  generateCommsPlan,
  generateRaci,
  generateRiskRegister,
  loadComms,
  loadRaci,
  loadRisks,
} from "@/server/governance";
import { commitSchedule, saveTimeline } from "@/server/schedule";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { testClockAllowed, fixToday, resetClock, todayDay } from "@/lib/clock";
import { isTestMode } from "@/lib/test-mode";

const tag = `tf${Date.now()}`;
let orgId = "";
let pm: Actor;
let id = "";

const originalProvider = process.env.AI_DEFAULT_PROVIDER;

beforeAll(async () => {
  // The test-only "no AI" switch: every capability answers with its built-in template, never the Mock provider. NODE_ENV
  // is left alone, so this file is still in test mode and the fixed clock still works.
  process.env.AI_DEFAULT_PROVIDER = "none";
  fixToday("2026-10-31");
  const { organization, user } = await signupOrganization({
    name: "tfpm",
    email: `tfpm-${tag}@example.test`,
    password: "password123",
    organizationName: `tf ${tag}`,
  });
  orgId = organization.id;
  pm = { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
  resetRateLimits();
  id = (
    await createProjectFromIntake(pm, {
      name: "Template fixes",
      description:
        "Two-day partner conference for 300 attendees with venue, agenda and registration.",
      type: "EVENT_CONFERENCE",
      currency: "USD",
      scale: "MEDIUM",
      pmPosition: "Project Manager",
    })
  ).id;
  await generatePlan(pm, id);
});

afterAll(async () => {
  if (originalProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = originalProvider;
  resetClock();
  await prisma.project.deleteMany({ where: { organizationId: orgId } });
  await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
  await prisma.$disconnect();
});

const act = (name: string) => prisma.activity.findFirstOrThrow({ where: { projectId: id, name } });
const SETUP = "Venue set-up and technical rehearsal";

describe("this file's mode", () => {
  it("is test mode with the template switch on: the clock guard still allows a fixed clock, and the plan is a template", async () => {
    expect(process.env.NODE_ENV).not.toBe("production");
    expect(isTestMode()).toBe(true);
    expect(testClockAllowed()).toBe(true);
    expect(todayDay()).toBe("2026-10-31"); // fixToday worked (it throws outside test mode)
    expect(process.env.AI_DEFAULT_PROVIDER).toBe("none");
    // The plan came from the built-in template, not from the Mock provider.
    expect(await prisma.activity.count({ where: { projectId: id, name: SETUP } })).toBe(1);
    expect(
      await prisma.aIGenerationLog.count({ where: { organizationId: orgId, providerId: "MOCK" } })
    ).toBe(0);
  });
});

describe("as late as possible, stored with the plan", () => {
  it("the event template flags set-up and the readiness review, and nothing else", async () => {
    expect((await act(SETUP)).finishBeforeEvent).toBe(true);
    expect((await act("Final readiness review")).finishBeforeEvent).toBe(true);
    expect((await act("Execute Day 1")).finishBeforeEvent).toBe(false);
    expect((await act("Venue tear-down and equipment return")).finishBeforeEvent).toBe(false);
  });

  it("a saved plan keeps the flag, a change is saved, and a payload that leaves it out leaves it alone", async () => {
    const plan = await loadPlan(pm, id);
    const setup = plan.activities.find((a) => a.name === SETUP)!;
    expect(setup.finishBeforeEvent).toBe(true);
    const set = (on: boolean) => ({
      ...plan,
      activities: plan.activities.map((a) =>
        a.id === setup.id ? { ...a, finishBeforeEvent: on } : a
      ),
    });
    await savePlan(pm, id, set(false));
    expect((await act(SETUP)).finishBeforeEvent).toBe(false);
    const omitted = {
      ...plan,
      activities: plan.activities.map((a) => {
        const rest = { ...a };
        delete rest.finishBeforeEvent;
        return rest;
      }),
    };
    await savePlan(pm, id, omitted);
    expect((await act(SETUP)).finishBeforeEvent).toBe(false);
    await savePlan(pm, id, set(true));
    expect((await act(SETUP)).finishBeforeEvent).toBe(true);
  });
});

describe("the built-in registers for the event template", () => {
  it("stakeholders: add missing owner roles does not duplicate a library role, and describes the roles it adds", async () => {
    await generateStakeholders(pm, id);
    const before = await prisma.stakeholder.findMany({ where: { projectId: id } });
    expect(before.map((s) => s.name)).toEqual(
      expect.arrayContaining(["Marketing & Communications", "Sales", "CFO / Finance"])
    );
    const r = await addMissingOwnerRoles(pm, id);
    expect(r.added).not.toContain("Marketing Lead");
    expect(r.added).not.toContain("Sales Lead");
    expect(r.added).not.toContain("Finance Partner");
    expect(r.added).toEqual(expect.arrayContaining(["Programme Lead", "Logistics Lead"]));
    const after = await prisma.stakeholder.findMany({ where: { projectId: id } });
    for (const name of r.added) {
      const s = after.find((x) => x.name === name)!;
      expect(s.roleTitle.length, name).toBeGreaterThan(10);
      expect(s.roleTitle.toLowerCase(), name).not.toBe("role");
      expect((s.concerns ?? "").length, name).toBeGreaterThan(10);
      expect((s.engagementStrategy ?? "").length, name).toBeGreaterThan(10);
    }
    expect((await addMissingOwnerRoles(pm, id)).added).toEqual([]); // a second click adds nothing
  });

  it("RACI: an owner role maps to the existing stakeholder, and the functions the work touches are consulted", async () => {
    await saveTimeline(pm, id, {
      startDate: "2026-11-01",
      calendarId: null,
      bufferPct: 10,
      basis: "MOST_LIKELY",
      eventStartDate: "2027-02-04",
      eventFinishDate: "2027-02-05",
      eventFlexible: false,
    } as never);
    await commitSchedule(pm, id);
    await generateRaci(pm, id);
    const raci = await loadRaci(pm, id);
    const stakeholderId = (n: string) =>
      raci.stakeholders.find((s: { name: string }) => s.name === n)!.id;
    const roleOf = async (activity: string, stakeholder: string) => {
      const a = await act(activity);
      return raci.cells.find(
        (c: { activityId: string; stakeholderId: string }) =>
          c.activityId === a.id && c.stakeholderId === stakeholderId(stakeholder)
      )?.role;
    };
    expect(await roleOf("Launch promotion campaign", "Marketing & Communications")).toBe(
      "RESPONSIBLE"
    );
    expect(await roleOf("Negotiate and sign venue contract", "Legal & Compliance")).toBe(
      "CONSULTED"
    );
    // Finance Partner owns payments, so CFO / Finance (the same function) is Responsible there; on a sponsorship
    // task owned by Sales it is consulted.
    expect(await roleOf("Process supplier payments and track spend", "CFO / Finance")).toBe(
      "RESPONSIBLE"
    );
    expect(await roleOf("Secure sponsorships and partner commitments", "CFO / Finance")).toBe(
      "CONSULTED"
    );
    expect(await roleOf(SETUP, "Facilities")).toBe("CONSULTED");
  });

  it("risks: no title twice, the universal ones once at project level, owners from the workstream", async () => {
    await generateRiskRegister(pm, id);
    const { rows, workstreams } = await loadRisks(pm, id);
    const titles = rows.map((r) => r.title.trim().toLowerCase());
    expect(new Set(titles).size).toBe(titles.length);
    expect(
      rows
        .filter((r) => !r.workstreamId)
        .map((r) => r.title)
        .sort()
    ).toEqual(["Key people are not available when needed", "Key tasks overrun their estimates"]);
    const ws = (name: string) => workstreams.find((w) => w.name === name)!.id;
    const owners = (name: string) => [
      ...new Set(rows.filter((r) => r.workstreamId === ws(name)).map((r) => r.ownerRole)),
    ];
    // The register calls it "CFO / Finance": the risk owner takes the register's name.
    expect(owners("Finance & Procurement")).toEqual(["CFO / Finance"]);
    expect(owners("Venue & Logistics")).toEqual(["Logistics Lead"]);
    // Topping up one emptied workstream must not add the project-level risks a second time.
    await prisma.risk.deleteMany({
      where: { projectId: id, workstreamId: ws("Venue & Logistics") },
    });
    await generateRiskRegister(pm, id);
    const topped = (await loadRisks(pm, id)).rows;
    const toppedTitles = topped.map((r) => r.title.trim().toLowerCase());
    expect(new Set(toppedTitles).size).toBe(toppedTitles.length);
    expect(topped.filter((r) => !r.workstreamId)).toHaveLength(2);
    expect(
      topped.filter((r) => r.workstreamId === ws("Venue & Logistics")).length
    ).toBeGreaterThanOrEqual(2);
    await generateRiskRegister(pm, id, { replace: true });
    const again = (await loadRisks(pm, id)).rows.map((r) => r.title.trim().toLowerCase());
    expect(new Set(again).size).toBe(again.length);
  });
});

describe("default RACI, communication plan and tear-down for the event template", () => {
  const rolesOn = async (activityName: string) => {
    const a = await act(activityName);
    const raci = await loadRaci(pm, id);
    const name = new Map(
      raci.stakeholders.map((s: { id: string; name: string }) => [s.id, s.name])
    );
    return Object.fromEntries(
      raci.cells
        .filter((c: { activityId: string }) => c.activityId === a.id)
        .map((c: { stakeholderId: string; role: string }) => [name.get(c.stakeholderId), c.role])
    ) as Record<string, string>;
  };

  it("an Execute Day: Logistics Lead R, Facilities C, vendors C, Sponsor / customers / partners I, one A", async () => {
    const r = await rolesOn("Execute Day 1");
    expect(r).toMatchObject({
      "Logistics Lead": "RESPONSIBLE",
      Facilities: "CONSULTED",
      "External Vendors / Suppliers": "CONSULTED",
      "Project Sponsor": "INFORMED",
      "Customers / End Users": "INFORMED",
      Partners: "INFORMED",
    });
    expect(
      Object.values(r).filter((x) => x === "ACCOUNTABLE" || x === "ACCOUNTABLE_RESPONSIBLE")
    ).toHaveLength(1);
  });

  it("the PM's documents: the PM is A/R and the Sponsor is Consulted; gates keep their approver as A; nothing is invalid", async () => {
    for (const doc of [
      "Stakeholder Register",
      "Scope Statement",
      "Work Breakdown Structure",
      "Schedule & Budget Baseline",
      "Risk Register",
      "Communication Plan",
      "Lessons Learned",
    ]) {
      const r = await rolesOn(doc);
      expect(r["Project Manager"], doc).toBe("ACCOUNTABLE_RESPONSIBLE");
      expect(r["Project Sponsor"], doc).toBe("CONSULTED");
    }
    const gate = await rolesOn("Plan Approval");
    expect(Object.values(gate).filter((x) => x === "ACCOUNTABLE")).toHaveLength(1);
    expect(gate["Steering Committee"]).toBe("ACCOUNTABLE");
    expect((await loadRaci(pm, id)).violations).toEqual([]);
  });

  it("the communication plan has no row for the Project Manager", async () => {
    await generateCommsPlan(pm, id);
    const comms = await loadComms(pm, id);
    const pmRow = comms.stakeholders.find((s: { name: string }) => s.name === "Project Manager");
    expect(pmRow).toBeTruthy(); // the PM is in the register ...
    expect(comms.rows.some((r) => r.stakeholderId === pmRow!.id)).toBe(false); // ... but not an audience
    expect(comms.rows.some((r) => /project manager/i.test(r.audienceLabel))).toBe(false);
    expect(comms.rows.length).toBeGreaterThan(8);
  });

  it("the tear-down is held to the last event day: Friday 5 Feb, a weekend day in this calendar", async () => {
    const tear = await act("Venue tear-down and equipment return");
    expect(tear.heldToLastEventDay).toBe(true);
    expect(tear.plannedStart?.toISOString().slice(0, 10)).toBe("2027-02-05");
    expect(tear.plannedFinish?.toISOString().slice(0, 10)).toBe("2027-02-05");
  });
});
