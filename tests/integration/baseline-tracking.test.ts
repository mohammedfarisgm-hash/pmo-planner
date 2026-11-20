import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import {
  PlanValidationError,
  createProjectFromIntake,
  generatePlan,
  loadPlan,
  savePlan,
  type IntakeInput,
} from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { generateRaci, loadRaci, saveRaci } from "@/server/governance";
import { commitSchedule, saveTimeline } from "@/server/schedule";
import {
  BaselineBlockedError,
  BaselineError,
  approveAndBaseline,
  compareBaselineVersions,
  loadBaselineReadiness,
  loadBaselineVersion,
  rebaseline,
} from "@/server/baseline";
import {
  TrackingError,
  applyScheduleChange,
  assignActivity,
  confirmReplan,
  loadMyTasks,
  loadProgressHistory,
  loadTracking,
  proposeScheduleChange,
  updateProgress,
} from "@/server/tracking";
import { updateOrgSettings, SettingsValidationError } from "@/server/org-settings";
import { ForbiddenError } from "@/lib/auth/permissions";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday, resetClock } from "@/lib/clock";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

const tag = `bt${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor;
let member: Actor; // contributor on the project
let viewer: Actor; // read-only on the project
let stranger: Actor; // same org, no access
let B: Actor; // another organization
let projectId = ""; // fully prepared, then baselined by the tests
let tightId = ""; // a window that cannot be met
let otherId = ""; // a second project in the org (for cross-project ids)

const START = "2027-03-07"; // a Sunday
const WIDE = "2027-12-30";
const TIGHT = "2027-03-25";

const intake = (name: string): IntakeInput => ({
  name,
  description: "Two-day company conference for 300 employees with venue, agenda and registration.",
  type: "PRODUCT_LAUNCH", // a non-event type: a plain finish date needs no event dates to baseline
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
});
const timeline = (finish: string) => ({
  startDate: START,
  finishDate: finish,
  calendarId: null,
  bufferPct: 10,
  basis: "MOST_LIKELY",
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
  role: "PROJECT_MANAGER" | "TEAM_MEMBER" | "VIEWER"
) {
  const { user } = await createOrgUser(by, {
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    role,
  });
  return { userId: user.id, organizationId: by.organizationId, role } as Actor;
}

/** A project with a plan, stakeholders and a timeline. RACI and the saved schedule are left to the test. */
async function prepared(name: string, finish: string) {
  const id = (await createProjectFromIntake(pm, intake(name))).id;
  await generatePlan(pm, id);
  await saveStakeholders(pm, id, [sh("new-1", "Project Sponsor"), sh("new-2", "Venue Manager")]);
  await saveTimeline(pm, id, timeline(finish));
  return id;
}
/** Everything the baseline needs: a complete RACI, and the schedule saved with gate approvers. */
async function makeReady(id: string) {
  await generateRaci(pm, id);
  await commitSchedule(pm, id);
}

const leafTasks = async (id: string) =>
  (await loadTracking(pm, id)).rows.filter((r) => r.isLeaf && r.kind === "task");

beforeAll(async () => {
  resetRateLimits();
  admin = await signup("bta");
  B = await signup("btb");
  pm = await addUser(admin, "btpm", "PROJECT_MANAGER");
  member = await addUser(admin, "btmem", "TEAM_MEMBER");
  viewer = await addUser(admin, "btview", "TEAM_MEMBER");
  stranger = await addUser(admin, "btstr", "TEAM_MEMBER");
  projectId = await prepared("Baseline Conference", WIDE);
  tightId = await prepared("Tight Conference", TIGHT);
  otherId = await prepared("Other Conference", WIDE);
  for (const id of [projectId, tightId, otherId]) {
    await prisma.projectMember.create({
      data: { projectId: id, userId: member.userId, role: "CONTRIBUTOR" },
    });
    await prisma.projectMember.create({
      data: { projectId: id, userId: viewer.userId, role: "VIEWER" },
    });
  }
});

afterEach(() => resetClock());

afterAll(async () => {
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

// -------------------------------------------------------------------------------------------
describe("Approve & Baseline: what blocks it, and the list of what to fix", () => {
  it("is refused while the RACI has violations and gates have no approver, and lists each", async () => {
    const r = await loadBaselineReadiness(pm, projectId);
    expect(r.canApprove).toBe(false);
    const kinds = new Set(r.blockers.map((b) => b.kind));
    expect(kinds.has("RACI")).toBe(true);
    expect(kinds.has("GATE_APPROVER")).toBe(true);
    expect(r.gates.length).toBeGreaterThan(0);
    expect(r.gates.every((g) => g.approverStakeholderId === null)).toBe(true);

    const err = await approveAndBaseline(pm, projectId).catch((e) => e);
    expect(err).toBeInstanceOf(BaselineBlockedError);
    expect((err as BaselineBlockedError).readiness.blockers.length).toBe(r.blockers.length);
    expect(await prisma.baseline.count({ where: { projectId } })).toBe(0);
    expect((await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).status).not.toBe(
      "BASELINED"
    );
  });

  it("is refused while there is no schedule", async () => {
    const empty = (await createProjectFromIntake(pm, intake("No timeline"))).id;
    await generatePlan(pm, empty);
    const r = await loadBaselineReadiness(pm, empty);
    expect(r.blockers.some((b) => b.kind === "NO_SCHEDULE")).toBe(true);
    await expect(approveAndBaseline(pm, empty)).rejects.toBeInstanceOf(BaselineBlockedError);
  });

  it("a missed finish is NOT a blocker on its own, but needs a written reason; nothing else can be acknowledged", async () => {
    // Tight window, RACI and approvers still missing: the other blockers stay blockers.
    const withReason = await approveAndBaseline(pm, tightId, {
      acknowledgementReason: "The sponsor accepts a late finish.",
    }).catch((e) => e);
    expect(withReason).toBeInstanceOf(BaselineBlockedError);
    expect((withReason as BaselineBlockedError).readiness.blockers.map((b) => b.kind)).toEqual(
      expect.arrayContaining(["RACI", "GATE_APPROVER"])
    );
    expect(await prisma.baseline.count({ where: { projectId: tightId } })).toBe(0);

    await makeReady(tightId);
    const r = await loadBaselineReadiness(pm, tightId);
    expect(r.blockers).toEqual([]);
    expect(r.needsAcknowledgement).toBe(true);
    expect(r.missedFinish?.message).toContain("after the requested finish");

    // No reason, a blank one, and a too-short one are all refused.
    for (const reason of [undefined, "", "   ", "late"]) {
      const e = await approveAndBaseline(pm, tightId, { acknowledgementReason: reason }).catch(
        (x) => x
      );
      expect(e).toBeInstanceOf(BaselineBlockedError);
    }
    expect(await prisma.baseline.count({ where: { projectId: tightId } })).toBe(0);
  });

  it("a missed finish with a written reason is baselined, and the reason is saved in the baseline and audited", async () => {
    const reason = "The venue is only available after the original date.";
    await approveAndBaseline(pm, tightId, { acknowledgementReason: `  ${reason}  ` });
    const v1 = await loadBaselineVersion(pm, tightId, 1);
    expect(v1.snapshot.acknowledgement).toMatchObject({ kind: "MISSED_FINISH", reason });
    expect(v1.snapshot.acknowledgement!.shortfallDays).toBeGreaterThan(0);
    const audits = await prisma.auditLog.findMany({
      where: {
        organizationId: admin.organizationId,
        entityType: "BaselineAcknowledgement",
        entityId: tightId,
      },
    });
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0].after)).toContain(reason);
    expect(audits[0].userId).toBe(pm.userId);
  });

  it("a clean plan is baselined: version 1, project BASELINED, baseline dates copied, RACI and risks in the snapshot", async () => {
    await makeReady(projectId);
    const r = await loadBaselineReadiness(pm, projectId);
    expect(r.blockers).toEqual([]);
    expect(r.canApprove).toBe(true);
    expect(r.gates.every((g) => g.approverStakeholderId !== null)).toBe(true);

    expect(await approveAndBaseline(pm, projectId)).toEqual({ version: 1 });
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(project.status).toBe("BASELINED");
    const acts = await prisma.activity.findMany({ where: { projectId } });
    expect(acts.every((a) => a.baselineStart && a.baselineFinish)).toBe(true);
    expect(acts.every((a) => a.baselineStart!.getTime() === a.plannedStart!.getTime())).toBe(true);
    const v1 = await loadBaselineVersion(pm, projectId, 1);
    expect(v1.reason).toBeNull();
    expect(v1.snapshot.acknowledgement).toBeNull();
    expect(v1.snapshot.activities).toHaveLength(acts.length);
    expect(v1.snapshot.raci.length).toBeGreaterThan(0);
    expect(v1.snapshot.window.start).toBe(START);
    expect(
      await prisma.auditLog.count({ where: { entityType: "Baseline", entityId: projectId } })
    ).toBe(1);
  });

  it("cannot be approved twice, and the wizard can no longer change a baselined project", async () => {
    await expect(approveAndBaseline(pm, projectId)).rejects.toBeInstanceOf(BaselineError);
    await expect(saveRaci(pm, projectId, [])).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("a baseline is immutable", () => {
  it("the database refuses to change a saved baseline", async () => {
    await expect(
      prisma.baseline.updateMany({ where: { projectId }, data: { reason: "rewritten history" } })
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      prisma.$executeRaw`UPDATE "Baseline" SET "snapshot" = '{}'::jsonb WHERE "projectId" = ${projectId}`
    ).rejects.toThrow();
    expect(
      (await loadBaselineVersion(pm, projectId, 1)).snapshot.activities.length
    ).toBeGreaterThan(0);
  });
});

describe("who may do what", () => {
  it("only people with baseline rights can approve; foreign and missing projects look the same", async () => {
    await expect(approveAndBaseline(member, otherId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approveAndBaseline(viewer, otherId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approveAndBaseline(stranger, otherId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approveAndBaseline(B, otherId)).rejects.toThrow("Project not found");
    await expect(approveAndBaseline(B, "does-not-exist")).rejects.toThrow("Project not found");
    await expect(loadBaselineReadiness(B, otherId)).rejects.toThrow("Project not found");
    await expect(loadTracking(B, projectId)).rejects.toThrow("Project not found");
    await expect(loadTracking(stranger, projectId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      rebaseline(member, projectId, { reason: "A good enough reason." })
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prisma.baseline.count({ where: { projectId: otherId } })).toBe(0);
  });
});

// -------------------------------------------------------------------------------------------
describe("progress", () => {
  it("is refused before a baseline exists", async () => {
    const act = await prisma.activity.findFirstOrThrow({
      where: { projectId: otherId, isMilestone: false, isGate: false },
    });
    await expect(
      updateProgress(pm, otherId, act.id, { status: "IN_PROGRESS", percentComplete: 10 })
    ).rejects.toThrow(/baseline/);
  });

  it("a team member can update only what is assigned to them", async () => {
    fixToday("2027-03-10");
    const [first, second] = await leafTasks(projectId);
    await expect(
      updateProgress(member, projectId, first.id, { status: "IN_PROGRESS", percentComplete: 20 })
    ).rejects.toThrow(/assigned to you/);

    await expect(assignActivity(member, projectId, first.id, member.userId)).rejects.toBeInstanceOf(
      ForbiddenError
    ); // only people who can edit assign work
    await expect(assignActivity(pm, projectId, first.id, stranger.userId)).rejects.toThrow(
      "Person not found"
    );
    await assignActivity(pm, projectId, first.id, member.userId);

    const done = await updateProgress(member, projectId, first.id, {
      status: "IN_PROGRESS",
      percentComplete: 20,
      comment: "Kick-off done.",
    });
    expect(done.value).toMatchObject({
      status: "IN_PROGRESS",
      percentComplete: 20,
      actualStart: "2027-03-10",
    });
    expect((await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).status).toBe(
      "EXECUTING"
    );
    const hist = await loadProgressHistory(pm, projectId, first.id);
    expect(hist[0]).toMatchObject({
      percentComplete: 20,
      comment: "Kick-off done.",
      by: expect.any(String),
    });
    expect(
      await prisma.auditLog.count({ where: { entityType: "Progress", entityId: first.id } })
    ).toBe(1);
    // Not theirs: still refused.
    await expect(
      updateProgress(member, projectId, second.id, { status: "DONE", percentComplete: 100 })
    ).rejects.toThrow(/assigned to you/);
    // A viewer can never report, even on work that was assigned to them (here: assigned while they could still report,
    // before their role became Viewer; nobody can assign work to a Viewer now, see the next test).
    await prisma.activity.update({ where: { id: second.id }, data: { assigneeId: viewer.userId } });
    await expect(
      updateProgress(viewer, projectId, second.id, { status: "IN_PROGRESS", percentComplete: 5 })
    ).rejects.toThrow("Missing project:update_progress");
    await assignActivity(pm, projectId, second.id, null);
    await expect(
      updateProgress(viewer, projectId, first.id, { status: "DONE", percentComplete: 100 })
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("work is offered to and given only to people who can report on it: never to a Viewer", async () => {
    // Found by using the application (Phase 10, slice B): a project Viewer was in the "Assigned to" list, and the server
    // accepted the assignment, although a Viewer can never report on the work.
    fixToday("2027-03-10");
    const [, , third] = await leafTasks(projectId);
    // An organization Viewer stays read-only on a project whatever project role they are given.
    const orgViewer = await addUser(admin, "btorgview", "VIEWER");
    await prisma.projectMember.create({
      data: { projectId, userId: orgViewer.userId, role: "CONTRIBUTOR" },
    });

    const offered = (await loadTracking(pm, projectId)).members.map((m) => m.id);
    expect(offered).toContain(pm.userId); // the owner
    expect(offered).toContain(member.userId); // a Contributor
    expect(offered).not.toContain(viewer.userId);
    expect(offered).not.toContain(orgViewer.userId);

    for (const who of [viewer, orgViewer])
      await expect(assignActivity(pm, projectId, third.id, who.userId)).rejects.toThrow(
        "Only someone who can report progress on this project can be given work."
      );
    const row = () => prisma.activity.findUniqueOrThrow({ where: { id: third.id } });
    expect((await row()).assigneeId).toBeNull();
    // Someone who can report still can be given it, and it can be taken back.
    await assignActivity(pm, projectId, third.id, member.userId);
    expect((await row()).assigneeId).toBe(member.userId);
    await assignActivity(pm, projectId, third.id, null);
    expect((await row()).assigneeId).toBeNull();
  });

  it("rejects inconsistent or future updates, groups and foreign ids", async () => {
    fixToday("2027-03-10");
    const [first] = await leafTasks(projectId);
    const bad = (input: unknown, id = first.id, who = pm) =>
      updateProgress(who, projectId, id, input);
    await expect(
      bad({ status: "IN_PROGRESS", percentComplete: 10, actualStart: "2027-03-11" })
    ).rejects.toThrow(/future/);
    await expect(bad({ status: "IN_PROGRESS", percentComplete: 140 })).rejects.toBeInstanceOf(
      TrackingError
    );
    await expect(bad({ status: "WRONG", percentComplete: 1 })).rejects.toBeInstanceOf(
      TrackingError
    );
    await expect(
      bad({
        status: "DONE",
        percentComplete: 100,
        actualStart: "2027-03-09",
        actualFinish: "2027-03-08",
      })
    ).rejects.toThrow(/before the start/);
    // A group: a throwaway activity with a child (removed again below).
    const group = await prisma.activity.create({
      data: { projectId, wbsCode: "99", name: "Group", processGroup: "EXECUTING", durationM: 0 },
    });
    const child = await prisma.activity.create({
      data: {
        projectId,
        wbsCode: "99.1",
        name: "Child",
        processGroup: "EXECUTING",
        durationM: 1,
        parentId: group.id,
      },
    });
    try {
      await expect(bad({ status: "DONE", percentComplete: 100 }, group.id)).rejects.toThrow(
        /individual activities/
      );
      await expect(assignActivity(pm, projectId, group.id, member.userId)).rejects.toThrow(
        /individual activities/
      );
    } finally {
      await prisma.activity.delete({ where: { id: child.id } });
      await prisma.activity.delete({ where: { id: group.id } });
    }
    // An activity of another project in the same organization, and a missing one.
    const foreign = await prisma.activity.findFirstOrThrow({ where: { projectId: otherId } });
    await expect(bad({ status: "DONE", percentComplete: 100 }, foreign.id)).rejects.toThrow(
      "Activity not found"
    );
    await expect(bad({ status: "DONE", percentComplete: 100 }, "nope")).rejects.toThrow(
      "Activity not found"
    );
    await expect(assignActivity(pm, projectId, foreign.id, member.userId)).rejects.toThrow(
      "Activity not found"
    );
  });

  it("done means 100% and has a finish date; the dashboard numbers use the injected clock", async () => {
    fixToday("2027-03-20");
    const [first, second] = await leafTasks(projectId);
    const r = await updateProgress(pm, projectId, second.id, {
      status: "DONE",
      percentComplete: 30,
    });
    expect(r.value).toMatchObject({
      status: "DONE",
      percentComplete: 100,
      actualFinish: "2027-03-20",
    });
    const a = await loadTracking(pm, projectId);
    const b = await loadTracking(pm, projectId);
    expect(a.today).toBe("2027-03-20");
    expect(a.metrics).toEqual(b.metrics); // deterministic
    expect(a.metrics.spi).not.toBeNull();
    expect(a.metrics.overallPercent).toBeGreaterThan(0);
    expect(a.metrics.rag).not.toBeNull();
    expect(a.rows.find((x) => x.id === first.id)?.assigneeName).toBeTruthy();
    // Later "today": the SPI changes with the clock, nothing else does.
    fixToday("2027-04-20");
    const later = await loadTracking(pm, projectId);
    expect(later.today).toBe("2027-04-20");
    expect(later.metrics.plannedValue).toBeGreaterThan(a.metrics.plannedValue);
    expect(later.overdue.length).toBeGreaterThanOrEqual(a.overdue.length);
  });

  it("lists my tasks with overdue and due-this-week", async () => {
    fixToday("2027-04-20");
    const mine = await loadMyTasks(member);
    expect(mine.today).toBe("2027-04-20");
    const all = [...mine.overdue, ...mine.dueThisWeek, ...mine.later];
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((t) => t.projectId === projectId)).toBe(true);
    expect((await loadMyTasks(stranger)).overdue).toEqual([]);
    expect((await loadMyTasks(B)).later).toEqual([]);
  });
});

// -------------------------------------------------------------------------------------------
describe("auto re-planning: a diff to confirm, and the baseline stays put", () => {
  it("shows what the facts changed, refuses a stale hash, and applies only what was shown", async () => {
    fixToday("2027-04-20");
    const before = await prisma.activity.findMany({ where: { projectId }, orderBy: { id: "asc" } });
    const view = await loadTracking(pm, projectId);
    expect(view.replan).not.toBeNull();
    expect(view.replan!.changes.length).toBeGreaterThan(0);
    expect(view.replan!.changes.every((c) => c.kinds.length > 0)).toBe(true);

    await expect(confirmReplan(member, projectId, view.replan!.hash)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(confirmReplan(pm, projectId, "0000000000000000")).rejects.toThrow(/changed since/);
    expect(
      (await prisma.activity.findMany({ where: { projectId }, orderBy: { id: "asc" } }))[0]
        .plannedStart
    ).toEqual(before[0].plannedStart); // nothing was applied by the refused calls

    await confirmReplan(pm, projectId, view.replan!.hash);
    const after = await prisma.activity.findMany({ where: { projectId }, orderBy: { id: "asc" } });
    expect(
      after.some((a, i) => a.plannedStart!.getTime() !== before[i].plannedStart!.getTime())
    ).toBe(true);
    // The baseline did not move.
    after.forEach((a, i) => {
      expect(a.baselineStart).toEqual(before[i].baselineStart);
      expect(a.baselineFinish).toEqual(before[i].baselineFinish);
    });
    const again = await loadTracking(pm, projectId);
    expect(again.replan!.changes).toEqual([]);
    await expect(confirmReplan(pm, projectId, again.replan!.hash)).rejects.toThrow(
      /Nothing has changed/
    );
    expect(
      await prisma.auditLog.count({ where: { entityType: "Replan", entityId: projectId } })
    ).toBe(1);
  });
});

describe("drag to reschedule", () => {
  const free = async () => {
    const rows = (await loadTracking(pm, projectId)).rows;
    return (
      rows.find(
        (r) =>
          r.isLeaf && r.kind === "task" && r.status === "NOT_STARTED" && r.dependsOn.length === 0
      ) ?? rows.find((r) => r.isLeaf && r.kind === "task" && r.status === "NOT_STARTED")!
    );
  };

  it("a move sets a start-no-earlier-than constraint, snapped to a working day, after confirmation", async () => {
    fixToday("2027-04-20");
    const a = await free();
    // 2027-09-10 is a Friday: the nearest working day is the Thursday before it.
    const change = { kind: "move", activityId: a.id, start: "2027-09-10" };
    const p = await proposeScheduleChange(pm, projectId, change);
    expect(p.snapped.start).toBe("2027-09-09");
    expect(p.applicable).toBe(true);
    expect(await prisma.activity.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({
      startNoEarlierThan: null,
    });

    await expect(applyScheduleChange(pm, projectId, change, "stale")).rejects.toThrow(
      /changed since/
    );
    await expect(applyScheduleChange(member, projectId, change, p.hash)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await applyScheduleChange(pm, projectId, change, p.hash);
    const row = await prisma.activity.findUniqueOrThrow({ where: { id: a.id } });
    expect(row.startNoEarlierThan?.toISOString().slice(0, 10)).toBe("2027-09-09");
    expect(row.plannedStart!.toISOString().slice(0, 10)).toBe("2027-09-09");
    expect(row.baselineStart).not.toBeNull();
    const view = await loadTracking(pm, projectId);
    expect(view.rows.find((r) => r.id === a.id)?.startNoEarlierThan).toBe("2027-09-09");
    expect(
      await prisma.auditLog.count({ where: { entityType: "Reschedule", entityId: a.id } })
    ).toBe(1);

    // The constraint can be removed again, through the same confirmed path.
    const clear = { kind: "constraint", activityId: a.id, startNoEarlierThan: null };
    const cp = await proposeScheduleChange(pm, projectId, clear);
    await applyScheduleChange(pm, projectId, clear, cp.hash);
    expect(
      (await prisma.activity.findUniqueOrThrow({ where: { id: a.id } })).startNoEarlierThan
    ).toBeNull();
  });

  it("a resize changes the length in working days", async () => {
    fixToday("2027-04-20");
    const a = await free();
    const view = await loadTracking(pm, projectId);
    const row = view.rows.find((r) => r.id === a.id)!;
    const change = {
      kind: "resize",
      activityId: a.id,
      start: row.plannedStart!,
      end: "2027-12-01",
    };
    const p = await proposeScheduleChange(pm, projectId, change);
    expect(p.patch.duration).toBeGreaterThan(0);
    await applyScheduleChange(pm, projectId, change, p.hash);
    const saved = await prisma.activity.findUniqueOrThrow({ where: { id: a.id } });
    expect(Number(saved.durationM)).toBe(p.patch.duration);
    expect(saved.plannedFinish!.toISOString().slice(0, 10)).toBe("2027-12-01");
  });

  it("a drag that would break a dependency is shown as a conflict and is never applied", async () => {
    fixToday("2027-04-20");
    const rows = (await loadTracking(pm, projectId)).rows;
    const dependent = rows.find(
      (r) =>
        r.isLeaf &&
        r.kind === "task" &&
        r.status === "NOT_STARTED" &&
        r.dependsOn.length > 0 &&
        r.plannedStart
    )!;
    const change = { kind: "move", activityId: dependent.id, start: "2027-04-20" };
    const p = await proposeScheduleChange(pm, projectId, change);
    expect(p.blocked).not.toBeNull();
    expect(p.conflicts.some((c) => c.kind === "dependency_blocked")).toBe(true);
    expect(p.applicable).toBe(false);
    await expect(applyScheduleChange(pm, projectId, change, p.hash)).rejects.toThrow(
      /Nothing would change/
    );
    expect(
      (await prisma.activity.findUniqueOrThrow({ where: { id: dependent.id } })).startNoEarlierThan
    ).toBeNull();
  });

  it("rejects bad input, foreign ids and work that has started", async () => {
    fixToday("2027-04-20");
    const [first] = await leafTasks(projectId);
    await expect(
      proposeScheduleChange(pm, projectId, {
        kind: "move",
        activityId: first.id,
        start: "2027-13-40",
      })
    ).rejects.toBeInstanceOf(TrackingError);
    await expect(
      proposeScheduleChange(pm, projectId, { kind: "explode", activityId: first.id })
    ).rejects.toBeInstanceOf(TrackingError);
    const foreign = await prisma.activity.findFirstOrThrow({ where: { projectId: otherId } });
    await expect(
      proposeScheduleChange(pm, projectId, {
        kind: "move",
        activityId: foreign.id,
        start: "2027-05-01",
      })
    ).rejects.toThrow("Activity not found");
    await expect(
      proposeScheduleChange(B, projectId, {
        kind: "move",
        activityId: first.id,
        start: "2027-05-01",
      })
    ).rejects.toThrow("Project not found");
    await expect(
      proposeScheduleChange(member, projectId, {
        kind: "move",
        activityId: first.id,
        start: "2027-05-01",
      })
    ).rejects.toBeInstanceOf(ForbiddenError);
    // `first` was started earlier in these tests.
    await expect(
      proposeScheduleChange(pm, projectId, {
        kind: "move",
        activityId: first.id,
        start: "2027-05-01",
      })
    ).rejects.toThrow(/already started/);
  });
});

// -------------------------------------------------------------------------------------------
describe("re-baselining", () => {
  it("needs a written reason, and the plan must be confirmed first", async () => {
    fixToday("2027-04-20");
    await expect(rebaseline(pm, projectId, { reason: "" })).rejects.toThrow(/needs a reason/);
    await expect(rebaseline(pm, projectId, { reason: "too short" })).rejects.toThrow(/reason/);
    await expect(
      rebaseline(member, projectId, { reason: "A perfectly good reason." })
    ).rejects.toBeInstanceOf(ForbiddenError);
    // Moving "today" makes the facts move the plan again: that has to be confirmed before a new baseline.
    fixToday("2027-06-20");
    const e = await rebaseline(pm, projectId, {
      reason: "Scope was re-agreed with the sponsor.",
    }).catch((x) => x);
    expect(e).toBeInstanceOf(BaselineBlockedError);
    expect((e as BaselineBlockedError).readiness.blockers.map((b) => b.kind)).toContain(
      "PENDING_REPLAN"
    );
    expect(await prisma.baseline.count({ where: { projectId } })).toBe(1);
  });

  it("creates version 2, keeps version 1 exactly as it was, and logs the reason", async () => {
    fixToday("2027-06-20");
    const v1Before = await loadBaselineVersion(pm, projectId, 1);
    const view = await loadTracking(pm, projectId);
    if (view.replan && view.replan.changes.length)
      await confirmReplan(pm, projectId, view.replan.hash);

    const reason = "Scope was re-agreed with the sponsor.";
    // By now the work done is far behind the plan, so the finish date is missed: that needs its own
    // written acknowledgement, on top of the reason for re-baselining.
    const blocked = await rebaseline(pm, projectId, { reason }).catch((x) => x);
    expect(blocked).toBeInstanceOf(BaselineBlockedError);
    expect((blocked as BaselineBlockedError).readiness.missedFinish).not.toBeNull();
    expect(
      await rebaseline(pm, projectId, {
        reason: `  ${reason} `,
        acknowledgementReason: "The sponsor accepts the new finish date.",
      })
    ).toEqual({ version: 2 });
    const v1After = await loadBaselineVersion(pm, projectId, 1);
    expect(v1After).toEqual(v1Before); // the original baseline is never changed
    const v2 = await loadBaselineVersion(pm, projectId, 2);
    expect(v2.reason).toBe(reason);
    expect(v2.snapshot.acknowledgement?.reason).toBe("The sponsor accepts the new finish date.");
    const audit = await prisma.auditLog.findMany({
      where: { entityType: "Baseline", entityId: projectId },
      orderBy: { createdAt: "asc" },
    });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit[1].after)).toContain(reason);
    expect(JSON.stringify(audit[1].before)).toContain('"version":1');
    // The activities now carry version 2's dates; version 1 keeps its own in the snapshot.
    const acts = await prisma.activity.findMany({ where: { projectId } });
    expect(acts.every((a) => a.baselineStart!.getTime() === a.plannedStart!.getTime())).toBe(true);
    const delta = await compareBaselineVersions(pm, projectId, 1, 2);
    expect(delta.length).toBeGreaterThan(0);

    const t = await loadTracking(pm, projectId);
    expect(t.baselines.map((b) => b.version)).toEqual([2, 1]);
    expect(t.baselines[0].reason).toBe(reason);
    expect(t.baselines[1].reason).toBeNull();
    // A third version needs its own reason again.
    await expect(rebaseline(pm, projectId, { reason: "" })).rejects.toThrow(/needs a reason/);
    expect(await prisma.baseline.count({ where: { projectId } })).toBe(2);
  });
});

describe("RAG thresholds are an organization setting", () => {
  it("validates and saves them (Org Admin only)", async () => {
    const base = { name: `bta ${tag}`, defaultCurrency: "USD" as const, quadrantThreshold: 4 };
    await expect(
      updateOrgSettings(admin, { ...base, ragAmberPct: 80, ragRedPct: 90 })
    ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateOrgSettings(pm, { ...base, ragAmberPct: 90, ragRedPct: 80 })
    ).rejects.toBeInstanceOf(ForbiddenError);
    await updateOrgSettings(admin, { ...base, ragAmberPct: 90, ragRedPct: 70 });
    const org = await prisma.organization.findUniqueOrThrow({
      where: { id: admin.organizationId },
    });
    expect([org.ragAmberPct, org.ragRedPct]).toEqual([90, 70]);
    await updateOrgSettings(admin, base); // omitted = kept
    expect(
      (await prisma.organization.findUniqueOrThrow({ where: { id: admin.organizationId } }))
        .ragRedPct
    ).toBe(70);
  });
});

describe("the RACI check is the one the baseline uses", () => {
  it("a violation introduced later blocks a re-baseline too", async () => {
    // (Direct DB edit: the wizard no longer allows RACI changes on a baselined project.)
    const raci = await loadRaci(pm, projectId);
    const cell = raci.cells.find((c) => c.role === "ACCOUNTABLE")!;
    await prisma.raciAssignment.deleteMany({
      where: { projectId, activityId: cell.activityId, stakeholderId: cell.stakeholderId },
    });
    fixToday("2027-06-20");
    const r = await loadBaselineReadiness(pm, projectId);
    expect(r.blockers.some((b) => b.kind === "RACI")).toBe(true);
    await expect(
      rebaseline(pm, projectId, { reason: "A perfectly good reason." })
    ).rejects.toBeInstanceOf(BaselineBlockedError);
    await prisma.raciAssignment.create({ data: { projectId, ...cell } });
  });
});

describe("the start-no-earlier-than constraint in the plan editor", () => {
  it("is saved, loaded, kept when a payload leaves it out, and removed with null", async () => {
    const plan = await loadPlan(pm, otherId);
    const target = plan.activities.find((a) => !a.isGate && !a.isMilestone)!;
    expect(target.startNoEarlierThan).toBeNull();

    const set = (value: string | null | undefined) => ({
      ...plan,
      activities: plan.activities.map((a) => {
        if (a.id !== target.id) return a;
        const { startNoEarlierThan: _drop, ...rest } = a;
        void _drop;
        return value === undefined ? rest : { ...rest, startNoEarlierThan: value };
      }),
    });
    const find = (p: Awaited<ReturnType<typeof loadPlan>>) =>
      p.activities.find((a) => a.id === target.id)!.startNoEarlierThan;

    expect(find(await savePlan(pm, otherId, set("2027-05-02")))).toBe("2027-05-02");
    expect(find(await savePlan(pm, otherId, set(undefined)))).toBe("2027-05-02"); // left out: kept
    await expect(savePlan(pm, otherId, set("2027-02-30"))).rejects.toBeInstanceOf(
      PlanValidationError
    );
    expect(find(await loadPlan(pm, otherId))).toBe("2027-05-02"); // the bad save changed nothing
    expect(find(await savePlan(pm, otherId, set(null)))).toBeNull(); // removed
  });
});
