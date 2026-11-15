import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { addHoliday } from "@/server/calendars";
import { createProjectFromIntake, generatePlan, type IntakeInput } from "@/server/wizard";
import { addMissingOwnerRoles, saveStakeholders } from "@/server/stakeholders";
import { generateCommsPlan, generateRaci, generateRiskRegister } from "@/server/governance";
import { commitSchedule, saveTimeline } from "@/server/schedule";
import { approveAndBaseline } from "@/server/baseline";
import {
  approveChangeRequest,
  loadChangeControl,
  raiseChangeRequest,
  rejectChangeRequest,
  withdrawChangeRequest,
} from "@/server/change-control";
import { loadTracking, updateProgress } from "@/server/tracking";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday } from "@/lib/clock";
import type { ChangeOp } from "@/lib/change/ops";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

/**
 * A REAL project for the export samples and the export consistency tests: made only through the application's own services
 * (no hand-written model), on the fixed clock.
 *
 *  - Sunday-to-Thursday working week (Friday and Saturday are the weekend), one public holiday on Thursday 1 April 2027.
 *  - Earliest start Sunday 7 March 2027; a THREE-day event Thursday 3 June to Saturday 5 June 2027, so the event includes
 *    the weekend: Execute Day 1-3 are pinned to those calendar days.
 *  - Baselined on 7 March; today (the export date) is Monday 12 April 2027: work that should be finished by then is
 *    reported done (with actual dates on or before that day), one activity is in progress and one is overdue.
 *  - Four change requests with real impact: approved, rejected, withdrawn (by its raiser) and pending.
 */
export const REAL_SAMPLE = {
  start: "2027-03-07",
  holiday: "2027-04-01",
  eventStart: "2027-06-03",
  eventFinish: "2027-06-05",
  changesDay: "2027-03-24",
  exportDate: "2027-04-12",
  projectName: "Annual Partner Conference",
} as const;

const person = (
  id: string,
  name: string,
  roleTitle: string,
  power: number,
  interest: number,
  over: Partial<StakeholderRowInput> = {}
): StakeholderRowInput => ({
  id,
  name,
  roleTitle,
  isExternal: false,
  power,
  interest,
  attitude: "SUPPORTER",
  concerns: "",
  engagementStrategy: "",
  linkedUserId: null,
  contactEmail: null,
  ...over,
});

const addOp = (
  workstreamId: string,
  id: string,
  name: string,
  duration: number,
  after: string | null
): ChangeOp => ({
  op: "ADD_ACTIVITY",
  id,
  workstreamId,
  parentId: null,
  name,
  description: "",
  deliverable: "",
  processGroup: "EXECUTING",
  duration,
  isMilestone: false,
  isGate: false,
  ownerRole: "Project Manager",
  approverStakeholderId: null,
  dependencies: after ? [{ predecessorId: after, type: "FS", lagDays: 0 }] : [],
});

export interface RealSampleProject {
  orgId: string;
  admin: Actor;
  pm: Actor;
  projectId: string;
  /** The stamps of the history were moved to the days of the story (needs a superuser database). */
  historyAligned: boolean;
  /** Delete everything the builder made. */
  cleanup: () => Promise<void>;
}

export async function buildRealSample(tag: string): Promise<RealSampleProject> {
  resetRateLimits();
  // The built-in templates, not the Mock provider's demonstration text (an export never carries Mock text).
  const previousProvider = process.env.AI_DEFAULT_PROVIDER;
  process.env.AI_DEFAULT_PROVIDER = "none";
  fixToday(REAL_SAMPLE.start);
  const { organization, user } = await signupOrganization({
    name: "Layla Hassan",
    email: `layla-${tag}@example.test`,
    password: "password123",
    organizationName: "Northwind Events",
  });
  const admin: Actor = {
    userId: user.id,
    organizationId: organization.id,
    role: "ORG_ADMIN",
  };
  const made = await createOrgUser(admin, {
    name: "Dana Reyes",
    email: `dana-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  const pm: Actor = {
    userId: made.user.id,
    organizationId: organization.id,
    role: "PROJECT_MANAGER",
  };
  const calendar = await prisma.calendar.findFirstOrThrow({
    where: { organizationId: organization.id },
  });
  await addHoliday(admin, calendar.id, { name: "Public holiday", date: REAL_SAMPLE.holiday });

  const intake: IntakeInput = {
    name: REAL_SAMPLE.projectName,
    description:
      "A three-day partner conference for 300 guests: venue, speakers, registration, catering and a closing dinner.",
    type: "EVENT_CONFERENCE",
    currency: "USD",
    scale: "MEDIUM",
    budgetAmount: 250000,
    pmPosition: "Project Manager",
  };
  const projectId = (await createProjectFromIntake(pm, intake)).id;
  await generatePlan(pm, projectId);
  await saveStakeholders(pm, projectId, [
    person("new-1", "Project Sponsor", "Executive sponsor", 5, 5, { linkedUserId: admin.userId }),
    person("new-2", "Project Manager", "Project manager", 4, 5, { linkedUserId: pm.userId }),
    person("new-3", "Venue Manager", "Venue", 3, 4),
    person("new-4", "Marketing Lead", "Marketing", 3, 4),
    person("new-5", "Partner Attendees", "Guests", 2, 5, {
      isExternal: true,
      attitude: "NEUTRAL",
    }),
  ]);
  await addMissingOwnerRoles(pm, projectId);
  await saveTimeline(pm, projectId, {
    startDate: REAL_SAMPLE.start,
    eventStartDate: REAL_SAMPLE.eventStart,
    eventFinishDate: REAL_SAMPLE.eventFinish,
    calendarId: null,
    bufferPct: 10,
    basis: "MOST_LIKELY",
  });
  await generateRaci(pm, projectId);
  await generateRiskRegister(pm, projectId);
  await generateCommsPlan(pm, projectId);
  await commitSchedule(pm, projectId);
  await approveAndBaseline(pm, projectId);

  // Two and a half weeks in (Wednesday 24 March): three change requests are raised and decided.
  await reportProgress(pm, projectId, REAL_SAMPLE.changesDay, { late: false });
  const early = (await loadTracking(pm, projectId)).rows;
  const control = await loadChangeControl(pm, projectId);
  const ws = control.form.workstreams[0].id;
  const anchor =
    early
      .filter((r) => r.isLeaf && r.kind === "task" && r.baselineStart! > REAL_SAMPLE.changesDay)
      .sort((x, y) => x.baselineStart!.localeCompare(y.baselineStart!))[0]?.id ?? null;
  const goLive = early.find((r) => r.name === "Go-Live Approval")!.id;
  const raise = (title: string, reason: string, ...operations: ChangeOp[]) =>
    raiseChangeRequest(pm, projectId, { title, reason, operations });
  // A new activity that Go-Live Approval waits for: its length is a real change to the preparation.
  const before = (key: string): ChangeOp => ({
    op: "SET_DEPENDENCY",
    successorId: goLive,
    predecessorId: key,
    type: "FS",
    lagDays: 0,
  });
  const r1 = await raise(
    "Add a VIP reception",
    "The sponsor wants a reception for the top partners.",
    addOp(ws, "new-1", "Plan the VIP reception", 3, anchor),
    before("new-1")
  );
  const r2 = await raise(
    "Add a live-streamed keynote",
    "Remote partners asked to follow the keynote online.",
    addOp(ws, "new-2", "Set up a live stream of the keynote", 8, anchor),
    before("new-2")
  );
  const r3 = await raise(
    "Add a photo booth",
    "Marketing would like a photo booth for the guests.",
    addOp(ws, "new-3", "Book the photo booth", 2, null)
  );
  const decide = await loadChangeControl(admin, projectId);
  const hash = decide.requests.find((r) => r.number === r1.number)!.impactHash;
  await approveChangeRequest(admin, projectId, r1.id, { impactHash: hash });
  fixToday("2027-03-25");
  await rejectChangeRequest(admin, projectId, r2.id, { comment: "Out of budget for this event." });
  await withdrawChangeRequest(pm, projectId, r3.id);

  // Time passes to the export date (Monday 12 April): work that was due has been reported, two items are late.
  await reportProgress(pm, projectId, REAL_SAMPLE.exportDate, { late: true });
  // The same morning a fourth request is raised and waits for the sponsor.
  await raise(
    "Move the event one week later",
    "The venue offered a better hall for the following week.",
    { op: "SET_EVENT_DATES", eventStartDate: "2027-06-10", eventFinishDate: "2027-06-12" }
  );

  const historyAligned = await alignHistory(projectId);
  if (previousProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = previousProvider;

  return {
    orgId: organization.id,
    admin,
    pm,
    projectId,
    historyAligned,
    cleanup: async () => {
      await prisma.project.deleteMany({ where: { organizationId: organization.id } });
      await prisma.organization.delete({ where: { id: organization.id } }).catch(() => {});
    },
  };
}

/**
 * The database stamps rows with the real time of the run, which would put a request "raised" in 2026 on a project baselined in
 * March 2027. For a sample whose history reads right, the stamps are moved to the days the story says they happened (local
 * database only: the triggers that protect baselines and decided requests are switched off for this one transaction, which
 * needs a superuser; where that is not allowed the stamps stay as they are).
 */
async function alignHistory(projectId: string): Promise<boolean> {
  const at = (day: string, time = "09:00:00") => new Date(`${day}T${time}.000Z`);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
      const baselines = await tx.baseline.findMany({
        where: { projectId },
        orderBy: { version: "asc" },
      });
      for (const b of baselines)
        await tx.baseline.update({
          where: { id: b.id },
          data: { createdAt: at(b.version === 1 ? REAL_SAMPLE.start : REAL_SAMPLE.changesDay) },
        });
      const requests = await tx.changeRequest.findMany({
        where: { projectId },
        orderBy: { number: "asc" },
      });
      const raised = [REAL_SAMPLE.changesDay, REAL_SAMPLE.changesDay, REAL_SAMPLE.changesDay];
      const decided: Record<string, string> = {
        APPROVED: REAL_SAMPLE.changesDay,
        REJECTED: "2027-03-25",
        WITHDRAWN: "2027-03-25",
      };
      for (const r of requests)
        await tx.changeRequest.update({
          where: { id: r.id },
          data: {
            createdAt: at(raised[r.number - 1] ?? REAL_SAMPLE.exportDate),
            decidedAt: decided[r.status] ? at(decided[r.status], "15:00:00") : null,
          },
        });
      const updates = await tx.progressUpdate.findMany({ where: { projectId } });
      for (const u of updates)
        await tx.progressUpdate.update({
          where: { id: u.id },
          data: {
            createdAt: at(
              (u.actualFinish ?? u.actualStart)?.toISOString().slice(0, 10) ??
                REAL_SAMPLE.exportDate,
              "16:00:00"
            ),
          },
        });
    });
    return true;
  } catch {
    // not a superuser: the real stamps stay
    return false;
  }
}

/**
 * Reports, on `day`, the work whose baseline dates have passed, through the progress service: tasks done exactly on their
 * baseline dates, gates and milestones signed off on their baseline day (except the Plan Approval, which stays with the
 * committee). With `late`, the last two tasks that were due are left behind: one in progress, one not started (overdue).
 */
async function reportProgress(pm: Actor, projectId: string, day: string, opts: { late: boolean }) {
  fixToday(day);
  const all = (await loadTracking(pm, projectId)).rows;
  const tasks = all
    .filter(
      (r) =>
        r.isLeaf &&
        r.kind === "task" &&
        r.baselineStart &&
        r.baselineFinish &&
        r.baselineFinish < day &&
        r.status !== "DONE"
    )
    .sort((x, y) => x.baselineFinish!.localeCompare(y.baselineFinish!));
  const leave = opts.late ? 2 : 0;
  for (const r of tasks.slice(0, Math.max(0, tasks.length - leave)))
    await updateProgress(pm, projectId, r.id, {
      status: "DONE",
      percentComplete: 100,
      actualStart: r.baselineStart,
      actualFinish: r.baselineFinish,
    });
  const behind = tasks.slice(Math.max(0, tasks.length - leave));
  if (behind[0])
    await updateProgress(pm, projectId, behind[0].id, {
      status: "IN_PROGRESS",
      percentComplete: 60,
      actualStart: behind[0].baselineStart,
      comment: "Waiting for the venue's floor plan.",
    });
  // the other one is left not started: overdue
  for (const r of all.filter(
    (x) =>
      (x.kind === "gate" || x.kind === "milestone") &&
      x.baselineFinish &&
      x.baselineFinish < day &&
      x.status !== "DONE" &&
      x.name !== "Plan Approval"
  ))
    await updateProgress(pm, projectId, r.id, {
      status: "DONE",
      percentComplete: 100,
      actualFinish: r.baselineFinish,
    });
}
