import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import {
  createProjectFromIntake,
  generatePlan,
  loadPlan,
  saveIntake,
  type IntakeInput,
} from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { createCalendar } from "@/server/calendars";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { ForbiddenError } from "@/lib/auth/permissions";
import {
  TimelineValidationError,
  addProjectBlackout,
  applyFeasibilityOption,
  commitSchedule,
  computeScheduleView,
  loadTimeline,
  removeProjectBlackout,
  saveTimeline,
  setGateApprover,
  suggestApprover,
} from "@/server/schedule";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

const tag = `sc${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor;
let member: Actor; // contributor on the project: can read, not edit
let stranger: Actor; // same org, no access
let B: Actor; // another organization
let projectId = "";

const WIDE = "2027-12-30"; // a window that fits comfortably
const TIGHT = "2027-03-25"; // far too short for a whole plan
const START = "2027-03-07"; // a Sunday

const intake = (over: Partial<IntakeInput> = {}): IntakeInput => ({
  name: "Scheduling project",
  description: "Two-day company conference for 300 employees with venue, agenda and registration.",
  type: "EVENT_CONFERENCE",
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
  ...over,
});
const timeline = (over: Record<string, unknown> = {}) => ({
  startDate: START,
  finishDate: WIDE,
  calendarId: null,
  bufferPct: 10,
  basis: "MOST_LIKELY",
  ...over,
});
const sh = (id: string, name: string): StakeholderRowInput => ({
  id,
  name,
  roleTitle: "Role",
  isExternal: false,
  power: 5,
  interest: 5,
  attitude: "SUPPORTER",
  concerns: "",
  engagementStrategy: "",
  linkedUserId: null,
  contactEmail: null,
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
async function addUser(
  by: Actor,
  label: string,
  role: "PROJECT_MANAGER" | "TEAM_MEMBER"
): Promise<Actor> {
  const { user } = await createOrgUser(by, {
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    role,
  });
  return { userId: user.id, organizationId: by.organizationId, role };
}
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const dayOf = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

beforeAll(async () => {
  resetRateLimits();
  admin = await signup("sca");
  B = await signup("scb");
  pm = await addUser(admin, "scpm", "PROJECT_MANAGER");
  member = await addUser(admin, "scmem", "TEAM_MEMBER");
  stranger = await addUser(admin, "scstr", "TEAM_MEMBER");
  const p = await createProjectFromIntake(pm, intake());
  projectId = p.id;
  await prisma.projectMember.create({
    data: { projectId, userId: member.userId, role: "CONTRIBUTOR" },
  });
  await generatePlan(pm, projectId);
  await saveStakeholders(pm, projectId, [
    sh("new-1", "Project Sponsor"),
    sh("new-2", "Steering Committee"),
  ]);
});

afterAll(async () => {
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

// -------------------------------------------------------------------------------------------
describe("Step 5: timeline", () => {
  it("starts empty with the org's default Sun-Thu calendar, 10% buffer and most-likely durations", async () => {
    const t = await loadTimeline(pm, projectId);
    expect(t).toMatchObject({
      startDate: null,
      finishDate: null,
      bufferPct: 10,
      basis: "MOST_LIKELY",
      canEdit: true,
    });
    expect(t.calendars[0].weekendDays).toEqual([5, 6]);
    expect(t.calendarId).toBe(t.calendars[0].id);
  });

  it("saves and reloads every field, and audits before and after", async () => {
    await saveTimeline(pm, projectId, timeline({ bufferPct: 15, basis: "PERT" }));
    const t = await loadTimeline(pm, projectId);
    expect(t).toMatchObject({ startDate: START, finishDate: WIDE, bufferPct: 15, basis: "PERT" });
    const log = await prisma.auditLog.findFirst({
      where: { entityType: "ProjectTimeline", entityId: projectId },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.before).toMatchObject({ startDate: null });
    expect(log?.after).toMatchObject({ startDate: START, basis: "PERT" });
    await saveTimeline(pm, projectId, timeline());
  });

  it("rejects a finish before the start, impossible dates, an oversized buffer and an unknown basis", async () => {
    for (const bad of [
      timeline({ finishDate: "2027-03-01" }),
      timeline({ startDate: "2027-02-30" }),
      timeline({ finishDate: "next month" }),
      timeline({ bufferPct: 51 }),
      timeline({ bufferPct: -1 }),
      timeline({ basis: "GUESS" }),
      "nonsense",
    ])
      await expect(saveTimeline(pm, projectId, bad)).rejects.toBeInstanceOf(
        TimelineValidationError
      );
    expect((await loadTimeline(pm, projectId)).finishDate).toBe(WIDE);
  });

  it("a calendar from another organization cannot be chosen", async () => {
    const foreign = await createCalendar(B, { name: "B only", weekendDays: [0, 6] });
    await expect(
      saveTimeline(pm, projectId, timeline({ calendarId: foreign.id }))
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveTimeline(pm, projectId, timeline({ calendarId: "nope" }))
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a contributor can read the timeline but not change it; a stranger and another organization can do neither", async () => {
    expect((await loadTimeline(member, projectId)).canEdit).toBe(false);
    await expect(saveTimeline(member, projectId, timeline())).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(loadTimeline(stranger, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(loadTimeline(B, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(saveTimeline(B, projectId, timeline())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a baselined project's timeline can no longer be changed", async () => {
    const p = await createProjectFromIntake(pm, intake({ name: "Frozen" }));
    await prisma.project.update({ where: { id: p.id }, data: { status: "BASELINED" } });
    await expect(saveTimeline(pm, p.id, timeline())).rejects.toBeInstanceOf(ForbiddenError);
    expect((await loadTimeline(pm, p.id)).canEdit).toBe(false);
  });
});

describe("project blackout dates", () => {
  it("adds, lists and removes a blackout, with audit", async () => {
    await addProjectBlackout(pm, projectId, { date: "2027-03-16", name: "Venue closed" });
    const t = await loadTimeline(pm, projectId);
    expect(t.projectBlackouts).toMatchObject([{ date: "2027-03-16", name: "Venue closed" }]);
    await removeProjectBlackout(pm, projectId, t.projectBlackouts[0].id);
    expect((await loadTimeline(pm, projectId)).projectBlackouts).toEqual([]);
    const actions = (
      await prisma.auditLog.findMany({
        where: { entityType: "ProjectBlackout", organizationId: admin.organizationId },
        orderBy: { createdAt: "asc" },
      })
    ).map((l) => l.action);
    expect(actions).toEqual(["CREATE", "DELETE"]);
  });

  it("rejects bad dates, empty names and duplicates", async () => {
    await addProjectBlackout(pm, projectId, { date: "2027-03-17", name: "Offsite" });
    await expect(
      addProjectBlackout(pm, projectId, { date: "2027-03-17", name: "Again" })
    ).rejects.toBeInstanceOf(TimelineValidationError);
    await expect(
      addProjectBlackout(pm, projectId, { date: "2027-13-01", name: "x" })
    ).rejects.toBeInstanceOf(TimelineValidationError);
    await expect(
      addProjectBlackout(pm, projectId, { date: "2027-03-18", name: "  " })
    ).rejects.toBeInstanceOf(TimelineValidationError);
    const t = await loadTimeline(pm, projectId);
    await removeProjectBlackout(pm, projectId, t.projectBlackouts[0].id);
  });

  it("an organization-wide holiday cannot be removed from a project, nor another project's blackout", async () => {
    const t = await loadTimeline(pm, projectId);
    const orgWide = await prisma.holiday.create({
      data: {
        calendarId: t.calendars[0].id,
        name: "National day",
        date: new Date("2027-09-23T00:00:00Z"),
      },
    });
    await expect(removeProjectBlackout(pm, projectId, orgWide.id)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    const other = await createProjectFromIntake(pm, intake({ name: "Other" }));
    await addProjectBlackout(pm, other.id, { date: "2027-04-01", name: "Other's" });
    const theirs = await prisma.holiday.findFirstOrThrow({ where: { projectId: other.id } });
    await expect(removeProjectBlackout(pm, projectId, theirs.id)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    expect(await prisma.holiday.count({ where: { id: { in: [orgWide.id, theirs.id] } } })).toBe(2);
  });

  it("only editors can add them, and another organization cannot", async () => {
    await expect(
      addProjectBlackout(member, projectId, { date: "2027-05-01", name: "x" })
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      addProjectBlackout(B, projectId, { date: "2027-05-01", name: "x" })
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

// -------------------------------------------------------------------------------------------
describe("Step 6: the schedule", () => {
  it("is not ready without dates, and says why", async () => {
    const p = await createProjectFromIntake(pm, intake({ name: "No dates" }));
    const v = await computeScheduleView(pm, p.id);
    expect(v.ready).toBe(false);
    expect(v.notReadyReason).toMatch(/start and finish dates/);
  });

  it("computes a full schedule with the project's holidays and blackouts, and saves NOTHING", async () => {
    await addProjectBlackout(pm, projectId, { date: "2027-03-16", name: "Venue closed" });
    await saveTimeline(pm, projectId, timeline());
    const v = await computeScheduleView(pm, projectId);
    expect(v.ready).toBe(true);
    expect(v.feasibility?.fits).toBe(true);
    expect(v.rows.length).toBeGreaterThan(30);
    expect(v.holidayDates).toContain("2027-03-16");
    for (const r of v.rows) {
      for (const d of [r.start, r.end]) {
        expect([5, 6], `${r.name} on ${d}`).not.toContain(weekday(d));
        expect(d, r.name).not.toBe("2027-03-16"); // the blackout
      }
    }
    const rows = await prisma.activity.findMany({ where: { projectId } });
    expect(rows.every((r) => r.plannedStart === null)).toBe(true);
    expect(v.hasSavedSchedule).toBe(false);
  });

  it("a contributor can view it (read-only); a stranger and another organization cannot", async () => {
    expect((await computeScheduleView(member, projectId)).canEdit).toBe(false);
    await expect(computeScheduleView(stranger, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(computeScheduleView(B, projectId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("saving stores the planned, early and late dates, the float and the critical flag on every activity", async () => {
    const v = await commitSchedule(pm, projectId);
    expect(v.hasSavedSchedule).toBe(true);
    const rows = await prisma.activity.findMany({ where: { projectId } });
    expect(rows.length).toBe(v.activityCount);
    for (const r of rows) {
      expect(
        r.plannedStart && r.plannedFinish && r.earlyStart && r.lateFinish,
        r.name
      ).toBeTruthy();
      for (const d of [r.plannedStart, r.plannedFinish, r.lateStart, r.lateFinish]) {
        const day = dayOf(d)!;
        expect([5, 6], `${r.name}: ${day}`).not.toContain(weekday(day));
        expect(day).not.toBe("2027-03-16");
      }
      expect(r.plannedStart! <= r.plannedFinish!).toBe(true);
      expect(r.totalFloat).toBeGreaterThanOrEqual(0);
    }
    expect(rows.some((r) => r.isCritical)).toBe(true);
    const log = await prisma.auditLog.findFirst({
      where: { entityType: "Schedule", entityId: projectId },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.after).toMatchObject({ fits: true });
  });

  it("the four gates are scheduled in order, and the project finishes inside the window", async () => {
    const gates = await prisma.activity.findMany({ where: { projectId, isGate: true } });
    const byKey = (k: string) => dayOf(gates.find((g) => g.standardKey === k)!.plannedFinish)!;
    expect(gates).toHaveLength(4);
    expect(byKey("GATE_CHARTER") <= byKey("GATE_PLAN")).toBe(true);
    expect(byKey("GATE_PLAN") <= byKey("GATE_GOLIVE")).toBe(true);
    expect(byKey("GATE_GOLIVE") <= byKey("GATE_CLOSURE")).toBe(true);
    expect(byKey("GATE_CLOSURE") <= WIDE).toBe(true);
  });

  it("each gate got a suggested approver from the stakeholder register", async () => {
    const gates = await prisma.activity.findMany({ where: { projectId, isGate: true } });
    const sponsor = await prisma.stakeholder.findFirstOrThrow({
      where: { projectId, name: "Project Sponsor" },
    });
    const steering = await prisma.stakeholder.findFirstOrThrow({
      where: { projectId, name: "Steering Committee" },
    });
    expect(gates.every((g) => g.approverStakeholderId)).toBe(true);
    const plan = gates.find((g) => g.standardKey === "GATE_PLAN")!;
    expect(plan.approverStakeholderId).toBe(steering.id); // its owner role is "Steering Committee"
    expect(gates.find((g) => g.standardKey === "GATE_CHARTER")!.approverStakeholderId).toBe(
      sponsor.id
    );
  });

  it("saving again changes nothing; after a plan change it reports exactly what moved", async () => {
    const again = await commitSchedule(pm, projectId);
    expect(again.changes).toEqual([]);
    const plan = await loadPlan(pm, projectId);
    const task = plan.activities.find(
      (a) => !a.isGate && !a.isMilestone && a.durationM > 0 && !a.standardKey
    )!;
    await prisma.activity.update({
      where: { id: task.id },
      data: {
        durationO: task.durationO + 5,
        durationM: task.durationM + 5,
        durationP: task.durationP + 5,
      },
    });
    const after = await computeScheduleView(pm, projectId);
    expect(after.changes.length).toBeGreaterThan(0);
    expect(after.changes.some((c) => c.id === task.id && c.kinds.includes("resized"))).toBe(true);
    await prisma.activity.update({
      where: { id: task.id },
      data: { durationO: task.durationO, durationM: task.durationM, durationP: task.durationP },
    });
    await commitSchedule(pm, projectId);
  });

  it("only editors can save a schedule", async () => {
    await expect(commitSchedule(member, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(commitSchedule(stranger, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(commitSchedule(B, projectId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a different calendar changes the weekend: a Saturday-Sunday week never uses Saturday or Sunday", async () => {
    const monFri = await createCalendar(admin, { name: "Mon-Fri", weekendDays: [0, 6] });
    const p = await createProjectFromIntake(pm, intake({ name: "Mon-Fri project" }));
    await generatePlan(pm, p.id);
    await saveTimeline(pm, p.id, timeline({ calendarId: monFri.id, startDate: "2027-03-08" }));
    const v = await computeScheduleView(pm, p.id);
    expect(v.weekendDays).toEqual([0, 6]);
    for (const r of v.rows)
      for (const d of [r.start, r.end]) expect([0, 6]).not.toContain(weekday(d));
    expect(v.rows.some((r) => weekday(r.start) === 5 || weekday(r.end) === 5)).toBe(true); // Fridays ARE used
  });
});

// -------------------------------------------------------------------------------------------
describe("the feasibility warning and its options", () => {
  async function tightProject(name: string, bufferPct = 10) {
    resetRateLimits();
    const p = await createProjectFromIntake(pm, intake({ name }));
    await generatePlan(pm, p.id);
    await saveStakeholders(pm, p.id, [sh("new-1", "Project Sponsor")]);
    await saveTimeline(pm, p.id, timeline({ finishDate: TIGHT, bufferPct }));
    return p.id;
  }

  it("a window that is too short produces a warning with the exact numbers and all the options", async () => {
    const id = await tightProject("Too tight");
    const v = await computeScheduleView(pm, id);
    expect(v.feasibility?.fits).toBe(false);
    expect(v.feasibility!.shortfallDays).toBeGreaterThan(10);
    expect(v.conflicts.map((c) => c.kind)).toEqual(
      expect.arrayContaining(["finish_at_risk", "negative_float"])
    );
    const ids = v.options.map((o) => o.id);
    expect(ids).toEqual(
      expect.arrayContaining(["extend", "parallelize", "resources", "remove_buffer"])
    );
    expect(ids[0]).toBe("extend");
    for (const o of v.options) {
      expect(o.riskNote.length).toBeGreaterThan(10);
      expect(o.changes.length).toBeGreaterThan(0);
    }
  });

  it("a window that fits has no options and no conflicts", async () => {
    const v = await computeScheduleView(pm, projectId);
    expect(v.options).toEqual([]);
    expect(v.conflicts.filter((c) => c.severity === "error")).toEqual([]);
  });

  it("(a) extend: moves the finish date to the projected finish, and the plan then fits", async () => {
    const id = await tightProject("Extend");
    const before = await computeScheduleView(pm, id);
    const v = await applyFeasibilityOption(pm, id, "extend");
    expect(v.feasibility?.fits).toBe(true);
    expect(v.feasibility?.requestedFinish).toBe(before.feasibility!.projectedFinish);
    expect((await loadTimeline(pm, id)).finishDate).toBe(before.feasibility!.projectedFinish);
    expect(v.hasSavedSchedule).toBe(true);
  });

  it("(e) remove the buffer: sets the buffer to zero", async () => {
    const id = await tightProject("No buffer");
    await applyFeasibilityOption(pm, id, "remove_buffer");
    expect((await loadTimeline(pm, id)).bufferPct).toBe(0);
  });

  it("(d) resources: shortens critical tasks in the stored plan, by exactly what the preview promised", async () => {
    const id = await tightProject("Resources");
    const before = await computeScheduleView(pm, id);
    const opt = before.options.find((o) => o.id === "resources")!;
    const planBefore = await loadPlan(pm, id);
    const v = await applyFeasibilityOption(pm, id, "resources");
    expect(v.feasibility!.requiredDays).toBe(opt.preview.requiredDays);
    const planAfter = await loadPlan(pm, id);
    const shorter = planAfter.activities.filter((a) => {
      const was = planBefore.activities.find((x) => x.id === a.id)!;
      return a.durationM < was.durationM;
    });
    expect(shorter.length).toBe(opt.changes.length);
    for (const a of shorter)
      expect(a.durationO <= a.durationM && a.durationM <= a.durationP).toBe(true);
  });

  it("(b) parallelize: turns the proposed FS links into SS links with the previewed lag", async () => {
    const id = await tightProject("Parallel");
    const before = await computeScheduleView(pm, id);
    const opt = before.options.find((o) => o.id === "parallelize")!;
    await applyFeasibilityOption(pm, id, "parallelize");
    const plan = await loadPlan(pm, id);
    for (const c of opt.changes) {
      if (c.kind !== "dependency") continue;
      const link = plan.activities
        .find((a) => a.id === c.activityId)!
        .dependencies.find((d) => d.predecessorId === c.predecessorId)!;
      expect(link).toMatchObject({ type: "SS", lagDays: c.lagDays });
    }
  });

  it("(c) defer: removes only non-standard critical work, and every PMBOK item and gate survives", async () => {
    const id = await tightProject("Defer");
    const before = await computeScheduleView(pm, id);
    const opt = before.options.find((o) => o.id === "defer");
    if (!opt) return; // a plan whose critical path is all standard items has nothing to defer
    const planBefore = await loadPlan(pm, id);
    await applyFeasibilityOption(pm, id, "defer");
    const planAfter = await loadPlan(pm, id);
    expect(planAfter.activities.length).toBe(planBefore.activities.length - opt.changes.length);
    const keys = (p: typeof planAfter) =>
      p.activities
        .filter((a) => a.standardKey)
        .map((a) => a.standardKey)
        .sort();
    expect(keys(planAfter)).toEqual(keys(planBefore));
  });

  it("a hand-picked subset of an option's changes is applied, and nothing more", async () => {
    const id = await tightProject("Subset");
    const before = await computeScheduleView(pm, id);
    const opt = before.options.find((o) => o.id === "resources")!;
    expect(opt.changes.length).toBeGreaterThan(1);
    const planBefore = await loadPlan(pm, id);
    await applyFeasibilityOption(pm, id, "resources", [opt.changes[0].key]);
    const planAfter = await loadPlan(pm, id);
    const changed = planAfter.activities.filter(
      (a) => a.durationM !== planBefore.activities.find((x) => x.id === a.id)!.durationM
    );
    expect(changed).toHaveLength(1);
  });

  it("rejects an option or change that the engine did not propose", async () => {
    const id = await tightProject("Forged");
    await expect(applyFeasibilityOption(pm, id, "teleport")).rejects.toBeInstanceOf(
      TimelineValidationError
    );
    await expect(
      applyFeasibilityOption(pm, id, "resources", ["duration:not-a-real-activity"])
    ).rejects.toBeInstanceOf(TimelineValidationError);
    await expect(applyFeasibilityOption(pm, id, "resources", [])).rejects.toBeInstanceOf(
      TimelineValidationError
    );
    expect((await loadTimeline(pm, id)).finishDate).toBe(TIGHT);
  });

  it("a valid change mixed with a forged one rejects the WHOLE request and applies nothing", async () => {
    const id = await tightProject("Mixed keys");
    const opt = (await computeScheduleView(pm, id)).options.find((o) => o.id === "resources")!;
    const planBefore = await loadPlan(pm, id);
    await expect(
      applyFeasibilityOption(pm, id, "resources", [opt.changes[0].key, "duration:forged-id"])
    ).rejects.toBeInstanceOf(TimelineValidationError);
    const planAfter = await loadPlan(pm, id);
    expect(planAfter.activities.map((a) => a.durationM)).toEqual(
      planBefore.activities.map((a) => a.durationM)
    );
  });

  it("an option that no longer applies (the plan now fits) is refused", async () => {
    const id = await tightProject("Stale");
    await applyFeasibilityOption(pm, id, "extend");
    await expect(applyFeasibilityOption(pm, id, "extend")).rejects.toBeInstanceOf(
      TimelineValidationError
    );
  });

  it("applying is audited with what was applied", async () => {
    const id = await tightProject("Audited");
    await applyFeasibilityOption(pm, id, "remove_buffer");
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "ScheduleOption", entityId: id },
    });
    expect(log.after).toMatchObject({ option: "remove_buffer" });
  });

  it("contributors, strangers and other organizations cannot apply an option", async () => {
    const id = await tightProject("Locked");
    for (const who of [member, stranger, B])
      await expect(applyFeasibilityOption(who, id, "extend")).rejects.toBeInstanceOf(
        ForbiddenError
      );
    expect((await loadTimeline(pm, id)).finishDate).toBe(TIGHT);
  });

  it("a baselined project cannot have options applied", async () => {
    const id = await tightProject("Baselined");
    await prisma.project.update({ where: { id }, data: { status: "BASELINED" } });
    await expect(applyFeasibilityOption(pm, id, "extend")).rejects.toBeInstanceOf(ForbiddenError);
  });
});

// -------------------------------------------------------------------------------------------
describe("gate approvers", () => {
  it("suggests the stakeholder named like the gate's owner role, else the sponsor", () => {
    const list = [
      { id: "a", name: "Project Sponsor" },
      { id: "b", name: "Steering Committee" },
    ];
    expect(suggestApprover("Steering Committee", list)).toBe("b");
    expect(suggestApprover("steering  committee", list)).toBe("b");
    expect(suggestApprover("Somebody Else", list)).toBe("a");
    expect(suggestApprover("", list)).toBe("a");
    expect(suggestApprover("Anyone", [{ id: "x", name: "Procurement" }])).toBeNull();
  });

  it("an editor can choose an approver from the project's register, and clear it; both are audited", async () => {
    const gate = await prisma.activity.findFirstOrThrow({
      where: { projectId, standardKey: "GATE_GOLIVE" },
    });
    const steering = await prisma.stakeholder.findFirstOrThrow({
      where: { projectId, name: "Steering Committee" },
    });
    await setGateApprover(pm, projectId, gate.id, steering.id);
    expect(
      (await prisma.activity.findUniqueOrThrow({ where: { id: gate.id } })).approverStakeholderId
    ).toBe(steering.id);
    await setGateApprover(pm, projectId, gate.id, null);
    expect(
      (await prisma.activity.findUniqueOrThrow({ where: { id: gate.id } })).approverStakeholderId
    ).toBeNull();
    expect(
      await prisma.auditLog.count({ where: { entityType: "GateApprover", entityId: gate.id } })
    ).toBe(2);
  });

  it("a stakeholder from another project or organization cannot be the approver", async () => {
    const gate = await prisma.activity.findFirstOrThrow({
      where: { projectId, standardKey: "GATE_GOLIVE" },
    });
    const otherProject = await createProjectFromIntake(pm, intake({ name: "Elsewhere" }));
    const [foreign] = await saveStakeholders(pm, otherProject.id, [sh("new-f", "Foreign sponsor")]);
    await expect(setGateApprover(pm, projectId, gate.id, foreign.id)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    const bProject = await createProjectFromIntake(B, intake({ name: "B project" }));
    const [bRow] = await saveStakeholders(B, bProject.id, [sh("new-b", "B sponsor")]);
    await expect(setGateApprover(pm, projectId, gate.id, bRow.id)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(setGateApprover(pm, projectId, gate.id, "no-such-id")).rejects.toBeInstanceOf(
      ForbiddenError
    );
  });

  it("only gates can have approvers, and only in this project", async () => {
    const task = await prisma.activity.findFirstOrThrow({ where: { projectId, isGate: false } });
    const sponsor = await prisma.stakeholder.findFirstOrThrow({
      where: { projectId, name: "Project Sponsor" },
    });
    await expect(setGateApprover(pm, projectId, task.id, sponsor.id)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    const other = await createProjectFromIntake(pm, intake({ name: "Another" }));
    await expect(
      setGateApprover(
        pm,
        other.id,
        (await prisma.activity.findFirstOrThrow({ where: { projectId, isGate: true } })).id,
        null
      )
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("contributors, strangers and other organizations cannot change approvers", async () => {
    const gate = await prisma.activity.findFirstOrThrow({
      where: { projectId, standardKey: "GATE_PLAN" },
    });
    const sponsor = await prisma.stakeholder.findFirstOrThrow({
      where: { projectId, name: "Project Sponsor" },
    });
    for (const who of [member, stranger, B])
      await expect(setGateApprover(who, projectId, gate.id, sponsor.id)).rejects.toBeInstanceOf(
        ForbiddenError
      );
  });

  it("removing a stakeholder from the register clears them as approver (the gate keeps existing)", async () => {
    const gate = await prisma.activity.findFirstOrThrow({
      where: { projectId, standardKey: "GATE_CHARTER" },
    });
    expect(gate.approverStakeholderId).toBeTruthy();
    const rows = await prisma.stakeholder.findMany({ where: { projectId } });
    const keep = rows.filter((r) => r.id !== gate.approverStakeholderId);
    await saveStakeholders(
      pm,
      projectId,
      keep.map((r) => sh(r.id, r.name))
    );
    const after = await prisma.activity.findUniqueOrThrow({ where: { id: gate.id } });
    expect(after.approverStakeholderId).toBeNull();
  });
});

// A timeline change in the intake does not disturb the schedule fields.
describe("unrelated edits", () => {
  it("editing the intake leaves the timeline alone", async () => {
    await saveIntake(pm, projectId, { constraints: "Must finish before Q4" });
    expect((await loadTimeline(pm, projectId)).finishDate).toBe(WIDE);
  });
});
