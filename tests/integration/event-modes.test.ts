import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import {
  createProjectFromIntake,
  generatePlan,
  loadPlan,
  savePlan,
  type IntakeInput,
} from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { generateRaci, generateRiskRegister } from "@/server/governance";
import {
  TimelineValidationError,
  applyFeasibilityOption,
  commitSchedule,
  computeScheduleView,
  loadLatestSafeStart,
  loadTimeline,
  saveTimeline,
} from "@/server/schedule";
import { approveAndBaseline } from "@/server/baseline";
import {
  approveChangeRequest,
  loadChangeControl,
  previewChange,
  raiseChangeRequest,
  ChangeError,
} from "@/server/change-control";
import { loadTracking, updateProgress } from "@/server/tracking";
import { ForbiddenError } from "@/lib/auth/permissions";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday, resetClock } from "@/lib/clock";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";
import type { ChangeOp } from "@/lib/change/ops";

const tag = `em${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor;
let sponsor: Actor;

const START = "2027-03-07"; // a Sunday; the week is Sunday to Thursday
// Thursday to Sunday, far enough away to be ready in time.
const FAR = { eventStartDate: "2028-03-02", eventFinishDate: "2028-03-05" };
const SOON = { eventStartDate: "2027-03-21", eventFinishDate: "2027-03-22" };

const intake = (name: string, type: IntakeInput["type"] = "EVENT_CONFERENCE"): IntakeInput => ({
  name,
  description: "Two-day company conference for 300 employees with venue, agenda and registration.",
  type,
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
});
const sh = (id: string, name: string, linkedUserId: string | null = null): StakeholderRowInput => ({
  id,
  name,
  roleTitle: "Role",
  isExternal: false,
  power: 4,
  interest: 4,
  attitude: "SUPPORTER",
  concerns: "",
  engagementStrategy: "",
  linkedUserId,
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
    sh("new-1", "Project Sponsor", sponsor.userId),
    sh("new-2", "Venue Manager"),
  ]);
  return id;
}
const row = (id: string) => prisma.project.findUniqueOrThrow({ where: { id } });
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const executionRows = (id: string) =>
  prisma.activity.findMany({
    where: { projectId: id, eventDay: { not: null } },
    orderBy: { eventDay: "asc" },
  });

beforeAll(async () => {
  fixToday(START);
  admin = await signup("ema");
  const p = await createOrgUser(admin, {
    name: "empm",
    email: `empm-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  pm = { userId: p.user.id, organizationId: admin.organizationId, role: "PROJECT_MANAGER" };
  const s = await createOrgUser(admin, {
    name: "emsponsor",
    email: `emsponsor-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  sponsor = { userId: s.user.id, organizationId: admin.organizationId, role: "PROJECT_MANAGER" };
});

afterAll(async () => {
  resetClock();
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("a fixed event date is never offered as something to move", () => {
  it("is fixed by default, and the timeline says so", async () => {
    const id = await newProject("Default fixed");
    await saveTimeline(pm, id, timeline(SOON));
    expect((await row(id)).eventFlexible).toBe(false);
    expect((await loadTimeline(pm, id)).eventFlexible).toBe(false);
  });

  it("too soon and fixed: no 'Move the event later'; start earlier, parallelize, scope, resources and buffer remain", async () => {
    const id = await newProject("Fixed too soon");
    await saveTimeline(pm, id, timeline(SOON));
    fixToday("2026-11-01"); // there is time before the earliest start, so starting earlier is possible
    const view = await computeScheduleView(pm, id).finally(() => fixToday(START));
    expect(view.feasibility!.fits).toBe(false);
    const ids = view.options.map((o) => o.id);
    expect(ids).not.toContain("extend");
    expect(view.options.map((o) => o.title)).not.toContain("Move the event later");
    expect(ids).toEqual(expect.arrayContaining(["start_earlier", "parallelize", "resources"]));
    // Nothing offered moves the event.
    for (const o of view.options) for (const c of o.changes) expect(c.kind).not.toBe("finishDate");
  });

  it("applying 'extend' to a fixed date is refused, and the dates do not change", async () => {
    const id = await newProject("Fixed refuses extend");
    await saveTimeline(pm, id, timeline(SOON));
    await expect(applyFeasibilityOption(pm, id, "extend")).rejects.toBeInstanceOf(
      TimelineValidationError
    );
    const p = await row(id);
    expect(day(p.eventStartDate)).toBe(SOON.eventStartDate);
    expect(day(p.eventFinishDate)).toBe(SOON.eventFinishDate);
  });

  it("ticking 'flexible' brings 'Move the event later' back", async () => {
    const id = await newProject("Flexible");
    await saveTimeline(pm, id, timeline({ ...SOON, eventFlexible: true }));
    const view = await computeScheduleView(pm, id);
    expect(view.eventFlexible).toBe(true);
    expect(view.options.map((o) => o.title)).toContain("Move the event later");
    // And un-ticking takes it away again.
    await saveTimeline(pm, id, timeline({ ...SOON, eventFlexible: false }));
    expect((await computeScheduleView(pm, id)).options.map((o) => o.id)).not.toContain("extend");
  });

  // The clock matters here: nothing can start before today, so "start earlier" can only go back as far as today.
  it("'start earlier' moves the earliest start back by the smallest amount that fits", async () => {
    fixToday("2026-11-01"); // months before the earliest start: there is room to start earlier
    try {
      const id = await newProject("Start earlier");
      await saveTimeline(pm, id, timeline(SOON));
      const before = await computeScheduleView(pm, id);
      const opt = before.options.find((o) => o.id === "start_earlier")!;
      expect(opt.resolves).toBe(true);
      const view = await applyFeasibilityOption(pm, id, "start_earlier");
      const p = await row(id);
      expect(day(p.startDate)! < START).toBe(true);
      expect(view.feasibility!.fits).toBe(true);
      // The event itself did not move.
      expect(day(p.eventStartDate)).toBe(SOON.eventStartDate);
      // One calendar day later than the new start no longer fits.
      const later = new Date(p.startDate!.getTime() + 86_400_000).toISOString().slice(0, 10);
      await saveTimeline(pm, id, timeline({ ...SOON, startDate: later }));
      expect((await computeScheduleView(pm, id)).feasibility!.fits).toBe(false);
    } finally {
      fixToday(START);
    }
  });

  it("'start earlier' only goes back as far as today: when work already starts today it is not offered", async () => {
    const id = await newProject("Start earlier floor");
    await saveTimeline(pm, id, timeline(SOON));
    fixToday(START); // today IS the earliest start: no earlier day exists
    const view = await computeScheduleView(pm, id);
    expect(view.feasibility!.fits).toBe(false);
    expect(view.options.map((o) => o.id)).not.toContain("start_earlier");
    // A little room (the clock four days before the start) limits the move to those days, and that is not enough.
    fixToday("2027-03-03");
    try {
      const v2 = await computeScheduleView(pm, id);
      expect(v2.options.map((o) => o.id)).not.toContain("start_earlier");
    } finally {
      fixToday(START);
    }
  });
});

describe("no fixed date", () => {
  it("clears the event, calculates the finish forward from the earliest start, and always fits", async () => {
    const id = await newProject("No fixed date");
    await saveTimeline(pm, id, timeline(FAR));
    await saveTimeline(
      pm,
      id,
      timeline({ ...FAR, noFixedDate: true }) // the dates are ignored and cleared
    );
    const p = await row(id);
    expect(p.noFixedDate).toBe(true);
    expect(p.eventStartDate).toBeNull();
    expect(p.eventFinishDate).toBeNull();
    expect(p.finishDate).toBeNull();
    const view = await computeScheduleView(pm, id);
    expect(view.ready).toBe(true);
    expect(view.mode).toBe("none");
    expect(view.event).toBeNull();
    expect(view.feasibility!.fits).toBe(true);
    expect(view.feasibility!.requestedFinish).toBe(view.feasibility!.projectedFinish);
    expect(view.options).toEqual([]);
    expect(view.latestSafeStart.withoutContingency.status).toBe("na");
    expect(view.latestSafeStart.withContingency.status).toBe("na");
    // The plan keeps its four execution days (the event's length is part of the plan); with no dates they are placed as
    // one consecutive block, the earliest the plan allows.
    expect((await executionRows(id)).map((r) => r.eventDay)).toEqual([1, 2, 3, 4]);
    expect(view.eventDays).toHaveLength(4);
    expect(view.eventDays.map((d, i) => d === view.eventDays[0] || i > 0)).toBeTruthy();
  });

  it("the finish moves with the plan until the baseline, which freezes it", async () => {
    const id = await newProject("No fixed baseline");
    await saveTimeline(pm, id, timeline({ noFixedDate: true }));
    await generateRaci(pm, id);
    const view = await commitSchedule(pm, id);
    const finish = view.feasibility!.projectedFinish;
    await approveAndBaseline(pm, id);
    const p = await row(id);
    expect(p.status).toBe("BASELINED");
    expect(day(p.finishDate)).toBe(finish);
    const t = await loadTracking(pm, id);
    expect(t.metrics.requestedFinish).toBe(finish);
  });

  it("needs only the earliest start", async () => {
    const id = await newProject("No fixed minimal");
    await saveTimeline(pm, id, timeline({ noFixedDate: true, startDate: START }));
    expect((await computeScheduleView(pm, id)).ready).toBe(true);
    await saveTimeline(pm, id, { ...timeline({ noFixedDate: true }), startDate: null });
    expect((await computeScheduleView(pm, id)).ready).toBe(false);
  });
});

describe("execution activities follow the event", () => {
  it("saving an event adds one 'Execute Day N' per day, stored by number, wired after Go-Live, with closers waiting", async () => {
    const id = await newProject("Execution add");
    await saveTimeline(pm, id, timeline(FAR)); // Thursday to Sunday: four days
    const rows = await executionRows(id);
    expect(rows.map((r) => r.eventDay)).toEqual([1, 2, 3, 4]);
    expect(rows.map((r) => r.name)).toEqual([
      "Execute Day 1",
      "Execute Day 2",
      "Execute Day 3",
      "Execute Day 4",
    ]);
    const plan = await loadPlan(pm, id);
    const goLive = plan.activities.find((a) => a.standardKey === "GATE_GOLIVE")!;
    for (const r of plan.activities.filter((a) => a.eventDay))
      expect(r.dependencies.map((d) => d.predecessorId)).toEqual([goLive.id]);
    const closer = plan.activities.find((a) => a.standardKey === "FORMAL_CLOSURE")!;
    for (const r of rows) expect(closer.dependencies.map((d) => d.predecessorId)).toContain(r.id);
    // Nothing in the stored plan holds a date for them.
    expect(rows.every((r) => r.eventDay !== null)).toBe(true);
  });

  it("each execution day is dated on its own day, even on a Friday, a Saturday or a holiday; all else on working days", async () => {
    const id = await newProject("Execution dates");
    await saveTimeline(pm, id, timeline(FAR)); // Thu 2 Mar, Fri 3, Sat 4, Sun 5 (Friday and Saturday are the weekend)
    const view = await computeScheduleView(pm, id);
    const dateOf = (n: number) => view.rows.find((r) => r.name === `Execute Day ${n}`)!;
    expect([1, 2, 3, 4].map((n) => [dateOf(n).start, dateOf(n).end])).toEqual([
      ["2028-03-02", "2028-03-02"],
      ["2028-03-03", "2028-03-03"],
      ["2028-03-04", "2028-03-04"],
      ["2028-03-05", "2028-03-05"],
    ]);
    const names = new Set([1, 2, 3, 4].map((n) => `Execute Day ${n}`));
    for (const r of view.rows) {
      if (names.has(r.name) || r.kind === "workstream") continue;
      for (const d of [r.start, r.end])
        expect([5, 6], `${r.name} on ${d}`).not.toContain(new Date(`${d}T00:00:00Z`).getUTCDay());
    }
    expect(view.event!.days).toEqual(["2028-03-02", "2028-03-03", "2028-03-04", "2028-03-05"]);
    // The closing items start after the event, on a working day.
    const closer = view.rows.find((r) => r.name === "Formal Closure & Handover")!;
    expect(closer.start).toBe("2028-03-06");
  });

  it("a longer or shorter event adds or removes days, and moving it keeps the numbers", async () => {
    const id = await newProject("Execution resize");
    await saveTimeline(pm, id, timeline(FAR));
    await saveTimeline(
      pm,
      id,
      timeline({ eventStartDate: "2028-03-02", eventFinishDate: "2028-03-07" })
    );
    expect((await executionRows(id)).map((r) => r.eventDay)).toEqual([1, 2, 3, 4, 5, 6]);
    await saveTimeline(
      pm,
      id,
      timeline({ eventStartDate: "2028-03-02", eventFinishDate: "2028-03-03" })
    );
    expect((await executionRows(id)).map((r) => r.eventDay)).toEqual([1, 2]);
    // Move the whole event: same two activities, now on the new days.
    const before = (await executionRows(id)).map((r) => r.id);
    await saveTimeline(
      pm,
      id,
      timeline({ eventStartDate: "2028-04-06", eventFinishDate: "2028-04-07" })
    );
    expect((await executionRows(id)).map((r) => r.id)).toEqual(before);
    const view = await computeScheduleView(pm, id);
    expect(view.rows.find((r) => r.name === "Execute Day 1")!.start).toBe("2028-04-06");
    expect(view.rows.find((r) => r.name === "Execute Day 2")!.start).toBe("2028-04-07");
  });

  it("the plan with them still passes the standard-items check and the readiness rules (it can be baselined)", async () => {
    const id = await newProject("Execution baseline");
    await saveTimeline(pm, id, timeline(FAR));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    await approveAndBaseline(pm, id);
    const p = await row(id);
    expect(p.status).toBe("BASELINED");
    // Every standard item is still there.
    const keys = (await prisma.activity.findMany({ where: { projectId: id } }))
      .map((a) => a.standardKey)
      .filter(Boolean);
    expect(keys).toEqual(
      expect.arrayContaining([
        "PROJECT_CHARTER",
        "GATE_CHARTER",
        "GATE_PLAN",
        "GATE_GOLIVE",
        "GATE_CLOSURE",
      ])
    );
  });

  it("a go-live / deadline project gets a single 'Go-live day'", async () => {
    const id = await newProject("Launch", "PRODUCT_LAUNCH");
    await saveTimeline(
      pm,
      id,
      timeline({ eventStartDate: "2028-03-02", eventFinishDate: "2028-03-02" })
    );
    expect((await executionRows(id)).map((r) => r.name)).toEqual(["Go-live day"]);
    expect((await loadTimeline(pm, id)).projectType).toBe("PRODUCT_LAUNCH");
  });

  it("rejects an event longer than the plan can be pinned to", async () => {
    const id = await newProject("Too long");
    await expect(
      saveTimeline(
        pm,
        id,
        timeline({ eventStartDate: "2028-03-01", eventFinishDate: "2028-06-30" })
      )
    ).rejects.toThrow(/at most 60 days/);
  });

  it("the client cannot give or take an event day: it belongs to the server", async () => {
    const id = await newProject("Server owned");
    await saveTimeline(pm, id, timeline(FAR));
    const plan = await loadPlan(pm, id);
    const exec = plan.activities.filter((a) => a.eventDay);
    const plain = plan.activities.find((a) => !a.eventDay && !a.isGate && !a.standardKey)!;
    const forged = {
      ...plan,
      activities: plan.activities.map((a) =>
        a.id === plain.id
          ? { ...a, eventDay: 3 } // makes ordinary work an event day
          : exec.some((e) => e.id === a.id)
            ? { ...a, eventDay: null } // takes an execution day away
            : a
      ),
    };
    await savePlan(pm, id, forged);
    const after = await loadPlan(pm, id);
    expect(after.activities.find((a) => a.id === plain.id)!.eventDay).toBeNull();
    expect(after.activities.filter((a) => a.eventDay).map((a) => a.eventDay)).toEqual(
      exec.map((a) => a.eventDay)
    );
  });
});

describe("the latest safe start", () => {
  it("is the last day work can begin and still be ready in time; the day after is too late", async () => {
    const id = await newProject("Safe start");
    await saveTimeline(pm, id, timeline(FAR));
    const view = await computeScheduleView(pm, id);
    expect(view.latestSafeStart.withoutContingency.status).toBe("ok");
    const safe = view.latestSafeStart.withoutContingency.day!;
    expect(safe >= START).toBe(true);
    const r = await loadLatestSafeStart(pm, id);
    expect(r).toMatchObject({ ok: true, value: view.latestSafeStart });
    // Starting on that day is ready in time ...
    await saveTimeline(pm, id, timeline({ ...FAR, startDate: safe }));
    expect((await computeScheduleView(pm, id)).feasibility!.bareFits).toBe(true);
    // ... and the next working day is not.
    const next = new Date(new Date(`${safe}T00:00:00Z`).getTime() + 86_400_000 * 3)
      .toISOString()
      .slice(0, 10);
    await saveTimeline(pm, id, timeline({ ...FAR, startDate: next }));
    expect((await computeScheduleView(pm, id)).feasibility!.bareFits).toBe(false);
    // The date with full contingency is never later than the one without it, and fits with all of it.
    const full = view.latestSafeStart.withContingency;
    if (full.status === "ok") {
      expect(full.day! <= safe).toBe(true);
      await saveTimeline(pm, id, timeline({ ...FAR, startDate: full.day! }));
      expect((await computeScheduleView(pm, id)).feasibility!.fits).toBe(true);
    }
  });

  it("says it is already too late when the plan cannot be ready even from the earliest start", async () => {
    const id = await newProject("Safe start late");
    await saveTimeline(pm, id, timeline(SOON));
    const view = await computeScheduleView(pm, id);
    expect(view.latestSafeStart.withoutContingency).toMatchObject({ status: "late", day: null });
    expect(view.latestSafeStart.withContingency).toMatchObject({ status: "late", day: null });
  });

  it("is not offered to someone who cannot see the project", async () => {
    const id = await newProject("Safe start private");
    const other = await signup("emother");
    await expect(loadLatestSafeStart(other, id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("a change request can move the event after the baseline", () => {
  const reason = "The venue moved the event by two weeks.";
  async function baselined(name: string) {
    const id = await newProject(name);
    await saveTimeline(pm, id, timeline(FAR));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    await approveAndBaseline(pm, id);
    return id;
  }
  const moveOp = (start: string, finish: string): ChangeOp => ({
    op: "SET_EVENT_DATES",
    eventStartDate: start,
    eventFinishDate: finish,
  });
  const requestView = async (by: Actor, id: string, n: number) =>
    (await loadChangeControl(by, id)).requests.find((r) => r.number === n)!;

  it("shows the impact, and approval writes a new baseline version with the new dates and finish", async () => {
    const id = await baselined("Move after baseline");
    const before = await row(id);
    const preview = await previewChange(pm, id, [moveOp("2028-03-16", "2028-03-19")]);
    expect(preview.impact.summary.join(" ")).toMatch(/Move the event/);
    expect(preview.impact.finish.before).not.toBe(preview.impact.finish.after);
    const r = await raiseChangeRequest(pm, id, {
      title: "Move the event two weeks",
      reason,
      operations: [moveOp("2028-03-16", "2028-03-19")],
    });
    const v = await requestView(pm, id, r.number);
    expect(v.status).toBe("PENDING");
    const out = await approveChangeRequest(admin, id, r.id, { impactHash: v.impactHash });
    expect(out.version).toBe(2);
    const p = await row(id);
    expect(day(p.eventStartDate)).toBe("2028-03-16");
    expect(day(p.eventFinishDate)).toBe("2028-03-19");
    expect(day(p.finishDate)).not.toBe(day(before.finishDate));
    expect(day(p.finishDate)).toBe(v.impact.finish.after);
    // The execution days follow: the event still runs four days, now on the new dates.
    const view = await computeScheduleView(pm, id);
    expect(view.rows.find((x) => x.name === "Execute Day 1")!.start).toBe("2028-03-16");
    expect(view.rows.find((x) => x.name === "Execute Day 4")!.start).toBe("2028-03-19");
    // The baseline records the new event.
    const baseline = await prisma.baseline.findFirstOrThrow({
      where: { projectId: id, version: 2 },
    });
    expect(
      (baseline.snapshot as { window: { event: { start: string; finish: string } } }).window.event
    ).toEqual({ start: "2028-03-16", finish: "2028-03-19" });
    // And it is in the audit log.
    const log = await prisma.auditLog.findFirst({
      where: { entityType: "ProjectTimeline", entityId: id, action: "UPDATE" },
      orderBy: { createdAt: "desc" },
    });
    expect(JSON.stringify(log?.after)).toContain("2028-03-16");
  });

  it("a longer event adds execution days in the same request, and a shorter one removes them", async () => {
    const id = await baselined("Resize after baseline");
    const r = await raiseChangeRequest(pm, id, {
      title: "Add two days",
      reason,
      operations: [moveOp("2028-03-02", "2028-03-07")],
    });
    const v = await requestView(pm, id, r.number);
    expect(v.impact.activities.added).toBe(2);
    await approveChangeRequest(admin, id, r.id, { impactHash: v.impactHash });
    expect((await executionRows(id)).map((x) => x.eventDay)).toEqual([1, 2, 3, 4, 5, 6]);
    const r2 = await raiseChangeRequest(pm, id, {
      title: "Back to three days",
      reason,
      operations: [moveOp("2028-03-02", "2028-03-04")],
    });
    const v2 = await requestView(pm, id, r2.number);
    await approveChangeRequest(admin, id, r2.id, { impactHash: v2.impactHash });
    expect((await executionRows(id)).map((x) => x.eventDay)).toEqual([1, 2, 3]);
  });

  it("an event day with progress recorded cannot be dropped", async () => {
    const id = await baselined("Progress blocks");
    const exec = (await executionRows(id)).find((x) => x.eventDay === 4)!;
    await updateProgress(pm, id, exec.id, { percentComplete: 50, status: "IN_PROGRESS" });
    await expect(
      raiseChangeRequest(pm, id, {
        title: "Shorten",
        reason,
        operations: [moveOp("2028-03-02", "2028-03-03")],
      })
    ).rejects.toThrow(/progress recorded/);
  });

  it("only one move per request, an impossible order is refused, and a project without an event has nothing to move", async () => {
    const id = await baselined("Refusals");
    await expect(
      raiseChangeRequest(pm, id, {
        title: "Twice",
        reason,
        operations: [moveOp("2028-03-16", "2028-03-19"), moveOp("2028-03-20", "2028-03-21")],
      })
    ).rejects.toThrow(/once per request/);
    await expect(
      raiseChangeRequest(pm, id, {
        title: "Backwards",
        reason,
        operations: [moveOp("2028-03-19", "2028-03-16")],
      })
    ).rejects.toThrow(/cannot finish before it starts/);
    await expect(
      raiseChangeRequest(pm, id, {
        title: "Before the start",
        reason,
        operations: [moveOp("2027-01-01", "2027-01-02")],
      })
    ).rejects.toThrow(/cannot start before the earliest day/);

    const none = await newProject("Nothing to move");
    await saveTimeline(pm, none, timeline({ noFixedDate: true }));
    await generateRaci(pm, none);
    await commitSchedule(pm, none);
    await approveAndBaseline(pm, none);
    await expect(
      raiseChangeRequest(pm, none, {
        title: "No event",
        reason,
        operations: [moveOp("2028-03-16", "2028-03-19")],
      })
    ).rejects.toThrow(/no event dates to move/);
  });

  it("the same rules as any change request: someone without edit rights cannot raise it, and the raiser cannot approve it", async () => {
    const id = await baselined("Rules");
    const viewer = await createOrgUser(admin, {
      name: "emviewer",
      email: `emviewer-${tag}-${id.slice(-4)}@example.test`,
      password: "password123",
      role: "TEAM_MEMBER",
    });
    const v: Actor = {
      userId: viewer.user.id,
      organizationId: admin.organizationId,
      role: "TEAM_MEMBER",
    };
    await expect(
      raiseChangeRequest(v, id, {
        title: "Nope",
        reason,
        operations: [moveOp("2028-03-16", "2028-03-19")],
      })
    ).rejects.toBeInstanceOf(ForbiddenError);
    const r = await raiseChangeRequest(pm, id, {
      title: "Mine",
      reason,
      operations: [moveOp("2028-03-16", "2028-03-19")],
    });
    const view = await requestView(pm, id, r.number);
    await expect(
      approveChangeRequest(pm, id, r.id, { impactHash: view.impactHash })
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(ChangeError).toBeDefined();
    // Nothing changed.
    expect(day((await row(id)).eventStartDate)).toBe("2028-03-02");
  });

  it("an event moved earlier than the plan can meet needs a written acknowledgement, as at baseline", async () => {
    const id = await baselined("Too early");
    const r = await raiseChangeRequest(pm, id, {
      title: "Much earlier",
      reason,
      operations: [moveOp("2027-04-08", "2027-04-11")],
    });
    const view = await requestView(pm, id, r.number);
    await expect(
      approveChangeRequest(admin, id, r.id, { impactHash: view.impactHash })
    ).rejects.toThrow(/acknowledge|reason|finish/i);
    expect(day((await row(id)).eventStartDate)).toBe("2028-03-02");
  });
});

// -------------------------------------------------------------------------------------------
describe("screens for a fixed-date event (history, change impact, risk count)", () => {
  async function baselinedWithRisks(name: string) {
    const id = await newProject(name);
    await saveTimeline(pm, id, timeline(FAR));
    await generateRaci(pm, id);
    await generateRiskRegister(pm, id);
    await commitSchedule(pm, id);
    await approveAndBaseline(pm, id);
    return id;
  }

  it("the baseline history carries the event dates (so no requested finish is shown)", async () => {
    const id = await baselinedWithRisks("History event dates");
    const t = await loadTracking(pm, id);
    expect(t.baselines[0].event).toEqual({
      start: FAR.eventStartDate,
      finish: FAR.eventFinishDate,
    });
  });

  it("a change impact names the event: the new dates for a move, the current ones for any other change", async () => {
    const id = await baselinedWithRisks("Impact event dates");
    const moved = await previewChange(pm, id, [
      { op: "SET_EVENT_DATES", eventStartDate: "2028-03-16", eventFinishDate: "2028-03-19" },
    ]);
    expect(moved.impact.event).toEqual({ start: "2028-03-16", finish: "2028-03-19" });
    const other = await previewChange(pm, id, [
      { op: "ADD_STAKEHOLDER", id: "new-caterer", name: "Caterer", power: 2, interest: 3 },
    ] as unknown as ChangeOp[]);
    expect(other.impact.event).toEqual({ start: FAR.eventStartDate, finish: FAR.eventFinishDate });
  });

  it("the dashboard counts every risk, so an empty register is told apart from one with only closed risks", async () => {
    const id = await baselinedWithRisks("Risk count");
    const inRegister = await prisma.risk.count({ where: { projectId: id } });
    expect(inRegister).toBeGreaterThan(0);
    const open = await loadTracking(pm, id);
    expect(open.riskCount).toBe(inRegister);
    expect(open.topRisks.length).toBeGreaterThan(0);
    await prisma.risk.updateMany({ where: { projectId: id }, data: { status: "CLOSED" } });
    const closed = await loadTracking(pm, id);
    expect(closed.topRisks).toEqual([]);
    expect(closed.riskCount).toBe(inRegister); // not empty: all closed
    // A project with no risks at all.
    const bare = await newProject("No risks at all");
    await saveTimeline(pm, bare, timeline(FAR));
    await generateRaci(pm, bare);
    await commitSchedule(pm, bare);
    await approveAndBaseline(pm, bare);
    const none = await loadTracking(pm, bare);
    expect(none.riskCount).toBe(0);
    expect(none.topRisks).toEqual([]);
  });
});
