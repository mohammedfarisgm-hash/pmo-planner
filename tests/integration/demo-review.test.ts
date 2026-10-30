import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { XMLParser } from "fast-xml-parser";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import {
  createProjectFromIntake,
  generatePlan,
  loadPlan,
  savePlan,
  type IntakeInput,
} from "@/server/wizard";
import { addMissingOwnerRoles, loadStakeholders, saveStakeholders } from "@/server/stakeholders";
import { generateRaci, loadRaci } from "@/server/governance";
import { commitSchedule, computeScheduleView, saveTimeline } from "@/server/schedule";
import { BaselineBlockedError, approveAndBaseline, loadBaselineReadiness } from "@/server/baseline";
import { loadTracking } from "@/server/tracking";
import { loadExportModel } from "@/server/exports";
import { buildMsProjectXml } from "@/lib/exports/msproject-xml/msproject";
import { buildTable } from "@/lib/exports/tables";
import { ForbiddenError } from "@/lib/auth/permissions";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday, resetClock } from "@/lib/clock";
import { reduceTransitive } from "@/lib/plan/reduce";
import { STANDARD_KEYS } from "@/lib/plan/standard";
import { matchesStandardItem } from "@/lib/plan/standard-match";
import { STANDARD_ITEMS } from "@/lib/plan/standard";
import { addCalendarDays, calendarDaysBetween } from "@/lib/scheduler";
import { roleOf } from "@/lib/raci/model";
import type { PlanActivity } from "@/lib/plan/types";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

const tag = `dr${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor;
let member: Actor;

const START = "2027-03-07"; // a Sunday; the week is Sunday to Thursday
const FAR = { eventStartDate: "2028-03-02", eventFinishDate: "2028-03-05" };

const intake = (name: string, type: IntakeInput["type"] = "EVENT_CONFERENCE"): IntakeInput => ({
  name,
  description: "Two-day company conference for 300 employees with venue, agenda and registration.",
  type,
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
});
const sh = (id: string, name: string, quadrant: "high" | "low" = "high"): StakeholderRowInput => ({
  id,
  name,
  roleTitle: "Role",
  isExternal: false,
  power: quadrant === "high" ? 5 : 2,
  interest: quadrant === "high" ? 5 : 2,
  attitude: "SUPPORTER",
  concerns: "",
  engagementStrategy: "",
  linkedUserId: null,
  contactEmail: null,
});
const timeline = (over: Record<string, unknown>) => ({
  startDate: START,
  calendarId: null,
  bufferPct: 10,
  basis: "MOST_LIKELY",
  ...over,
});

async function signup(label: string): Promise<Actor> {
  const { organization, user } = await signupOrganization({
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    organizationName: `${label} ${tag}`,
  });
  orgIds.push(organization.id);
  return { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
}

async function newProject(name: string, type: IntakeInput["type"] = "EVENT_CONFERENCE") {
  resetRateLimits();
  const id = (await createProjectFromIntake(pm, intake(name, type))).id;
  await generatePlan(pm, id);
  await saveStakeholders(pm, id, [
    sh("new-1", "Project Sponsor"),
    sh("new-2", "Steering Committee"),
  ]);
  return id;
}
const row = (id: string) => prisma.project.findUniqueOrThrow({ where: { id } });

/** Adds what a model writes after Go-Live: set-up, "Execute Day 1..N" CHAINED, tear-down (the plan of the real demo). */
async function addChainedExecution(id: string, days: number) {
  const plan = await loadPlan(pm, id);
  const goLive = plan.activities.find((a) => a.standardKey === "GATE_GOLIVE")!;
  const ws = goLive.workstreamId;
  const mk = (key: string, name: string, preds: string[], dur: number): PlanActivity => ({
    id: key,
    workstreamId: ws,
    parentId: null,
    wbsCode: "",
    name,
    description: "",
    deliverable: "",
    processGroup: "EXECUTING",
    durationO: dur,
    durationM: dur,
    durationP: dur,
    effortHours: null,
    ownerRole: "Project Manager",
    isMilestone: false,
    isGate: false,
    standardKey: null,
    dependencies: preds.map((p) => ({ predecessorId: p, type: "FS" as const, lagDays: 0 })),
  });
  const extra = [
    mk("new-setup", "Event set-up and final walkthrough", [goLive.id], 2),
    ...Array.from({ length: days }, (_, i) =>
      mk(`new-day${i + 1}`, `Execute Day ${i + 1}`, [i === 0 ? "new-setup" : `new-day${i}`], 1)
    ),
    mk("new-tear", "Event tear-down and handover", [`new-day${days}`], 2),
  ];
  await savePlan(pm, id, { ...plan, activities: [...plan.activities, ...extra] });
}

beforeAll(async () => {
  fixToday(START);
  admin = await signup("dra");
  const p = await createOrgUser(admin, {
    name: "drpm",
    email: `drpm-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  pm = { userId: p.user.id, organizationId: admin.organizationId, role: "PROJECT_MANAGER" };
  const m = await createOrgUser(admin, {
    name: "drmem",
    email: `drmem-${tag}@example.test`,
    password: "password123",
    role: "TEAM_MEMBER",
  });
  member = { userId: m.user.id, organizationId: admin.organizationId, role: "TEAM_MEMBER" };
});

afterAll(async () => {
  resetClock();
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("1. event days are one consecutive block", () => {
  const dates = (view: Awaited<ReturnType<typeof computeScheduleView>>, days: number) =>
    Array.from(
      { length: days },
      (_, i) => view.rows.find((r) => r.name === `Execute Day ${i + 1}`)!.start
    );

  it("no fixed date: the days a model wrote, chained, become consecutive days, whatever day of the week the first one is", async () => {
    let crossesWeekend = 0;
    for (let off = 0; off < 14; off++) {
      const id = await newProject(`Block ${off}`);
      await addChainedExecution(id, 3);
      await saveTimeline(
        pm,
        id,
        timeline({ noFixedDate: true, startDate: addCalendarDays(START, off) })
      );
      const view = await computeScheduleView(pm, id);
      expect(view.mode).toBe("none");
      const d = dates(view, 3);
      d.forEach((x, i) => expect(x, `start +${off}`).toBe(addCalendarDays(d[0], i)));
      if ([5, 6].some((w) => d.some((x) => new Date(`${x}T00:00:00Z`).getUTCDay() === w)))
        crossesWeekend++;
      // The plan recognised them: stored by number, no longer chained.
      const plan = await loadPlan(pm, id);
      const execs = plan.activities.filter((a) => a.eventDay);
      expect(execs.map((a) => a.eventDay).sort()).toEqual([1, 2, 3]);
      for (const e of execs)
        expect(
          e.dependencies.map((x) => plan.activities.find((a) => a.id === x.predecessorId)!.name)
        ).toEqual(["Event set-up and final walkthrough"]);
      expect(view.eventDays).toEqual(d);
    }
    // The sweep includes starts where the block runs across Friday and Saturday.
    expect(crossesWeekend).toBeGreaterThan(3);
  }, 120_000);

  it("an older project with only a finish date gets the same block", async () => {
    const id = await newProject("Legacy block");
    await addChainedExecution(id, 2);
    await saveTimeline(pm, id, timeline({ finishDate: "2028-12-30" }));
    const view = await computeScheduleView(pm, id);
    expect(view.mode).toBe("fixed");
    const d = dates(view, 2);
    expect(calendarDaysBetween(d[0], d[1])).toBe(1);
  });

  it("a fixed event keeps them on its own consecutive days", async () => {
    const id = await newProject("Fixed block");
    await addChainedExecution(id, 4);
    await saveTimeline(pm, id, timeline(FAR)); // Thursday to Sunday
    const view = await computeScheduleView(pm, id);
    expect(dates(view, 4)).toEqual(["2028-03-02", "2028-03-03", "2028-03-04", "2028-03-05"]);
  });

  it("the tear-down and the closing items follow the whole block, on working days", async () => {
    const id = await newProject("After the block");
    await addChainedExecution(id, 3);
    await saveTimeline(pm, id, timeline({ noFixedDate: true }));
    const view = await computeScheduleView(pm, id);
    const last = dates(view, 3).at(-1)!;
    for (const name of [
      "Event tear-down and handover",
      "Lessons Learned",
      "Formal Closure & Handover",
    ]) {
      const r = view.rows.find((x) => x.name === name)!;
      expect(r.start > last, name).toBe(true);
      expect([5, 6]).not.toContain(new Date(`${r.start}T00:00:00Z`).getUTCDay());
    }
  });
});

describe("2. an event project must say what it is ready for before it is baselined", () => {
  const kinds = async (id: string) =>
    (await loadBaselineReadiness(pm, id)).blockers.map((b) => b.kind);

  it("no event dates and no 'No fixed date': a blocker, and the baseline is refused", async () => {
    const id = await newProject("Blocked");
    await saveTimeline(pm, id, timeline({ finishDate: "2028-12-30" })); // the older way
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    expect(await kinds(id)).toContain("NO_EVENT_DATES");
    const blocker = (await loadBaselineReadiness(pm, id)).blockers.find(
      (b) => b.kind === "NO_EVENT_DATES"
    )!;
    expect(blocker.fixIn).toBe("timeline");
    expect(blocker.message).toMatch(/event dates|No fixed date/);
    await expect(approveAndBaseline(pm, id)).rejects.toBeInstanceOf(BaselineBlockedError);
    expect((await row(id)).status).not.toBe("BASELINED");
  });

  it("event dates clear it", async () => {
    const id = await newProject("Dates clear it");
    await saveTimeline(pm, id, timeline(FAR));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    expect(await kinds(id)).not.toContain("NO_EVENT_DATES");
    await approveAndBaseline(pm, id);
    expect((await row(id)).status).toBe("BASELINED");
  });

  it("so does an explicit 'No fixed date'", async () => {
    const id = await newProject("Explicit none");
    await saveTimeline(pm, id, timeline({ noFixedDate: true }));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    expect(await kinds(id)).not.toContain("NO_EVENT_DATES");
    await approveAndBaseline(pm, id);
    expect((await row(id)).status).toBe("BASELINED");
  });

  it("a project that is not an event is not asked: a plain finish date baselines as before", async () => {
    const id = await newProject("Not an event", "PRODUCT_LAUNCH");
    await saveTimeline(pm, id, timeline({ finishDate: "2028-12-30" }));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    expect(await kinds(id)).not.toContain("NO_EVENT_DATES");
  });
});

describe("6. warnings, not blockers", () => {
  it("an empty risk register, an empty communication plan and a charter with no budget or deliverables are warnings", async () => {
    const id = await newProject("Warnings");
    await saveTimeline(pm, id, timeline(FAR));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    const r = await loadBaselineReadiness(pm, id);
    expect(r.warnings.map((w) => w.kind).sort()).toEqual(
      ["NO_BUDGET", "NO_COMMS", "NO_DELIVERABLES", "NO_RISKS"].sort()
    );
    // None of them stops the baseline.
    expect(r.blockers).toEqual([]);
    expect(r.canApprove).toBe(true);
    await approveAndBaseline(pm, id);
    expect((await row(id)).status).toBe("BASELINED");
  });

  it("each goes away when its gap is filled", async () => {
    const id = await newProject("Warnings filled");
    await saveTimeline(pm, id, timeline(FAR));
    await prisma.project.update({
      where: { id },
      data: { budgetAmount: 50000, deliverables: "A two-day conference" },
    });
    await prisma.risk.create({
      data: {
        projectId: id,
        title: "Venue double-booked",
        description: "The venue is promised to two events.",
        category: "EXTERNAL",
        likelihood: 3,
        impact: 4,
        score: 12,
        strategy: "MITIGATE",
        status: "OPEN",
      },
    });
    await prisma.commPlanItem.create({
      data: {
        projectId: id,
        audienceLabel: "Team",
        informationNeeded: "Status",
        format: "Email",
        frequency: "Weekly",
        channel: "Email",
        ownerRole: "Project Manager",
      },
    });
    const r = await loadBaselineReadiness(pm, id);
    expect(r.warnings).toEqual([]);
  });
});

describe("4 and 7. a generated plan: each standard item once, no redundant links, control runs to closure", () => {
  it("every standard item and gate exactly once, and no second management workstream", async () => {
    const id = await newProject("Standard once");
    const plan = await loadPlan(pm, id);
    for (const key of STANDARD_KEYS)
      expect(
        plan.activities.filter((a) => a.standardKey === key),
        key
      ).toHaveLength(1);
    for (const item of STANDARD_ITEMS)
      expect(
        plan.activities.filter((a) => matchesStandardItem(item.key, !!item.isGate, a)),
        item.name
      ).toHaveLength(1);
    expect(plan.workstreams.filter((w) => /management/i.test(w.name)).length).toBeLessThanOrEqual(
      1
    );
    // Adding the event's days does not duplicate anything either.
    await saveTimeline(pm, id, timeline(FAR));
    const after = await loadPlan(pm, id);
    for (const key of STANDARD_KEYS)
      expect(
        after.activities.filter((a) => a.standardKey === key),
        key
      ).toHaveLength(1);
  });

  it("the saved plan has no redundant link", async () => {
    const id = await newProject("No redundant links");
    const plan = await loadPlan(pm, id);
    expect(reduceTransitive(plan).removed).toBe(0);
  });

  it("Change Control and Status Reporting start after Plan Approval and run until the closure gate", async () => {
    const id = await newProject("Control to closure");
    await saveTimeline(pm, id, timeline(FAR));
    const view = await computeScheduleView(pm, id);
    const at = (n: string) => view.rows.find((r) => r.name === n)!;
    for (const n of ["Change Control", "Status Reporting"]) {
      expect(at(n).start > at("Plan Approval").start, n).toBe(true);
      expect(at(n).end, n).toBe(at("Closure Sign-off").start);
      expect(at(n).isCritical, n).toBe(false);
    }
  });
});

describe("5. default RACI and the Step 4 suggestion", () => {
  it("lists the owner roles the plan uses that are not in the register, and adds them with one click", async () => {
    const id = await newProject("Owner roles");
    const before = await loadStakeholders(pm, id);
    expect(before.missingOwnerRoles.length).toBeGreaterThan(0);
    expect(before.missingOwnerRoles).not.toContain("Project Manager");
    const wanted = [...before.missingOwnerRoles];

    const done = await addMissingOwnerRoles(pm, id);
    expect(done.added.sort()).toEqual(wanted.sort());
    const after = await loadStakeholders(pm, id);
    expect(after.missingOwnerRoles).toEqual([]);
    for (const role of wanted) expect(after.rows.map((r) => r.name)).toContain(role);
    // Again: nothing is added twice.
    expect((await addMissingOwnerRoles(pm, id)).added).toEqual([]);
    expect((await loadStakeholders(pm, id)).rows).toHaveLength(after.rows.length);
  });

  it("only people who can edit the project, and only this project", async () => {
    const id = await newProject("Owner roles rights");
    await expect(addMissingOwnerRoles(member, id)).rejects.toBeInstanceOf(ForbiddenError);
    const other = await signup("drother");
    await expect(addMissingOwnerRoles(other, id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("with the owner roles in the register they are Responsible and the Project Manager Accountable; the Sponsor is never Responsible for ordinary work", async () => {
    const id = await newProject("RACI owners");
    await addMissingOwnerRoles(pm, id);
    await generateRaci(pm, id);
    const raci = await loadRaci(pm, id);
    const plan = await loadPlan(pm, id);
    const reg = await loadStakeholders(pm, id);
    const sponsor = reg.rows.find((r) => r.name === "Project Sponsor")!;
    const pmRow = reg.rows.find((r) => r.name === "Project Manager")!;
    const ordinary = plan.activities.filter(
      (a) =>
        !a.isGate &&
        a.standardKey !== "PROJECT_CHARTER" &&
        a.ownerRole &&
        a.ownerRole !== "Project Sponsor" && // work the plan gives to the Sponsor is theirs
        !plan.activities.some((c) => c.parentId === a.id)
    );
    expect(ordinary.length).toBeGreaterThan(5);
    for (const a of ordinary) {
      expect(roleOf(raci.cells, a.id, sponsor.id), a.name).not.toBe("RESPONSIBLE");
      const owner = reg.rows.find((r) => r.name.toLowerCase() === a.ownerRole.toLowerCase());
      if (owner && owner.id !== pmRow.id) {
        expect(roleOf(raci.cells, a.id, owner.id), a.name).toBe("RESPONSIBLE");
        expect(roleOf(raci.cells, a.id, pmRow.id), a.name).toBe("ACCOUNTABLE");
      }
    }
    // Gates and the charter: the Sponsor stands behind them.
    for (const g of plan.activities.filter((a) => a.isGate))
      expect(roleOf(raci.cells, g.id, sponsor.id), g.name).toBe("ACCOUNTABLE");
  });

  it("without them the Project Manager is Responsible and the Sponsor still is not", async () => {
    const id = await newProject("RACI no owners");
    await generateRaci(pm, id);
    const raci = await loadRaci(pm, id);
    const plan = await loadPlan(pm, id);
    const reg = await loadStakeholders(pm, id);
    const sponsor = reg.rows.find((r) => r.name === "Project Sponsor")!;
    const pmRow = reg.rows.find((r) => r.name === "Project Manager")!;
    const unlisted = plan.activities.filter(
      (a) =>
        !a.isGate &&
        a.ownerRole &&
        !reg.rows.some((r) => r.name.toLowerCase() === a.ownerRole.toLowerCase()) &&
        !plan.activities.some((c) => c.parentId === a.id)
    );
    expect(unlisted.length).toBeGreaterThan(3);
    for (const a of unlisted) {
      expect(roleOf(raci.cells, a.id, pmRow.id), a.name).toBe("RESPONSIBLE");
      expect(roleOf(raci.cells, a.id, sponsor.id), a.name).not.toBe("RESPONSIBLE");
    }
  });
});

describe("3. every export ends on the same finish", () => {
  it("a baselined project: the model, the Excel timeline and the MS Project file agree, and the buffer is accounted for", async () => {
    const id = await newProject("Same finish");
    await saveTimeline(pm, id, timeline(FAR));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    await approveAndBaseline(pm, id);
    const model = await loadExportModel(pm, id);
    const t = await loadTracking(pm, id);
    expect(model.meta.forecastFinish).toBe(t.metrics.forecastFinish);
    expect(model.meta.baselineFinish).toBe(t.metrics.baselineFinish);
    const finish = model.meta.forecastFinish!;
    // No activity ends after the finish; the last one ends on it, or the buffer line accounts for the days after it.
    const lastActivity = model.activities
      .map((a) => a.plannedFinish!)
      .sort()
      .at(-1)!;
    expect(lastActivity <= finish).toBe(true);
    if (lastActivity < finish) {
      expect(model.meta.buffer?.tailDays).toBeGreaterThan(0);
      expect(model.meta.buffer?.tailFinish).toBe(finish);
      expect(model.meta.buffer?.lastActivityFinish).toBe(lastActivity);
    }
    const timelineRows = buildTable(model, "timeline").rows;
    expect(String(timelineRows.find((r) => r.item === "Forecast finish")!.date)).toContain(finish);
    const doc = new XMLParser({ ignoreAttributes: false, parseTagValue: false }).parse(
      buildMsProjectXml(model)
    ).Project;
    expect(String(doc.FinishDate).slice(0, 10)).toBe(finish);
  });
});
