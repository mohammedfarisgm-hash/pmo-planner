import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, type IntakeInput } from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { generateRaci } from "@/server/governance";
import {
  TimelineValidationError,
  applyFeasibilityOption,
  commitSchedule,
  computeScheduleView,
  loadTimeline,
  saveTimeline,
} from "@/server/schedule";
import { approveAndBaseline, rebaseline } from "@/server/baseline";
import { loadTracking } from "@/server/tracking";
import { ForbiddenError } from "@/lib/auth/permissions";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { fixToday, resetClock } from "@/lib/clock";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";

const tag = `ev${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor;
let member: Actor;

const START = "2027-03-07"; // a Sunday
const FAR = { eventStartDate: "2028-03-05", eventFinishDate: "2028-03-07" };
const SOON = { eventStartDate: "2027-03-21", eventFinishDate: "2027-03-22" };

const intake = (name: string): IntakeInput => ({
  name,
  description: "Two-day company conference for 300 employees with venue, agenda and registration.",
  type: "EVENT_CONFERENCE",
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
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

async function newProject(name: string) {
  resetRateLimits();
  const id = (await createProjectFromIntake(pm, intake(name))).id;
  await generatePlan(pm, id);
  await saveStakeholders(pm, id, [sh("new-1", "Project Sponsor"), sh("new-2", "Venue Manager")]);
  return id;
}
const row = (id: string) => prisma.project.findUniqueOrThrow({ where: { id } });
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

beforeAll(async () => {
  fixToday(START);
  admin = await signup("eva");
  const { user } = await createOrgUser(admin, {
    name: "evpm",
    email: `evpm-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  pm = { userId: user.id, organizationId: admin.organizationId, role: "PROJECT_MANAGER" };
  const m = await createOrgUser(admin, {
    name: "evmem",
    email: `evmem-${tag}@example.test`,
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

describe("saving the timeline: earliest start and the event's dates", () => {
  it("stores the three dates and no finish date: the finish is worked out from the plan", async () => {
    const id = await newProject("Timeline saved");
    await saveTimeline(pm, id, timeline(FAR));
    const p = await row(id);
    expect(day(p.startDate)).toBe(START);
    expect(day(p.eventStartDate)).toBe("2028-03-05");
    expect(day(p.eventFinishDate)).toBe("2028-03-07");
    expect(p.finishDate).toBeNull();
    const t = await loadTimeline(pm, id);
    expect(t).toMatchObject({ startDate: START, ...FAR, finishDate: null });
  });

  it("a stored finish date from an older project is dropped when the event dates are given", async () => {
    const id = await newProject("Legacy to event");
    await saveTimeline(pm, id, timeline({ finishDate: "2027-09-30" }));
    expect(day((await row(id)).finishDate)).toBe("2027-09-30");
    await saveTimeline(pm, id, timeline({ ...FAR, finishDate: "2027-09-30" }));
    expect((await row(id)).finishDate).toBeNull();
  });

  it.each([
    [
      "only the event start",
      { eventStartDate: "2028-03-05" },
      /both the event start and the event finish/,
    ],
    [
      "only the event finish",
      { eventFinishDate: "2028-03-05" },
      /both the event start and the event finish/,
    ],
    [
      "an event that ends before it starts",
      { eventStartDate: "2028-03-07", eventFinishDate: "2028-03-05" },
      /cannot finish before it starts/,
    ],
    [
      "an event before the earliest start",
      { eventStartDate: "2027-03-01", eventFinishDate: "2027-03-02" },
      /cannot start before the earliest day/,
    ],
    [
      "a malformed date",
      { eventStartDate: "05/03/2028", eventFinishDate: "07/03/2028" },
      /real date/,
    ],
  ])("refuses %s", async (_label, over, message) => {
    const id = await newProject(`Refuses ${_label}`);
    await expect(saveTimeline(pm, id, timeline(over))).rejects.toThrow(message);
    await expect(saveTimeline(pm, id, timeline(over))).rejects.toBeInstanceOf(
      TimelineValidationError
    );
    expect((await row(id)).eventStartDate).toBeNull();
  });

  it("still accepts the old way: a start and a finish date, no event", async () => {
    const id = await newProject("Old way");
    await saveTimeline(pm, id, timeline({ finishDate: "2027-12-30" }));
    const view = await computeScheduleView(pm, id);
    expect(view.ready).toBe(true);
    expect(view.event).toBeNull();
    expect(view.feasibility!.requestedFinish).toBe("2027-12-30");
    await expect(saveTimeline(pm, id, timeline({ finishDate: "2027-01-01" }))).rejects.toThrow(
      /on or after the start date/
    );
  });

  it("is refused to people who cannot edit the project", async () => {
    const id = await newProject("Permissions");
    await expect(saveTimeline(member, id, timeline(FAR))).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("the schedule with an event", () => {
  it("is not ready until the event dates are set, and says so", async () => {
    const id = await newProject("Not ready");
    await saveTimeline(pm, id, timeline({}));
    const view = await computeScheduleView(pm, id);
    expect(view.ready).toBe(false);
    expect(view.notReadyReason).toMatch(/earliest start and the event dates/);
  });

  it("an event far enough away is ready in time, with the finish worked out and Go-Live before the event", async () => {
    const id = await newProject("Ready");
    await saveTimeline(pm, id, timeline(FAR));
    const view = await computeScheduleView(pm, id);
    expect(view.ready).toBe(true);
    expect(view.feasibility!.fits).toBe(true);
    expect(view.options).toEqual([]);
    expect(view.event).toMatchObject({ start: "2028-03-05", finish: "2028-03-07", ready: true });
    expect(view.event!.spareDays!).toBeGreaterThan(20);
    expect(view.event!.goLiveDate! < "2028-03-05").toBe(true);
    // The finish nobody typed in: after the event, from the plan.
    expect(view.event!.requestedFinish >= "2028-03-07").toBe(true);
    expect(view.feasibility!.requestedFinish).toBe(view.event!.requestedFinish);
    // The closing items wait for the event to be over.
    const closing = view.rows.find((r) => r.name === "Lessons Learned")!;
    expect(closing.start > "2028-03-07").toBe(true);
    // Nothing on a weekend (Friday and Saturday here).
    for (const r of view.rows) {
      expect([5, 6]).not.toContain(new Date(`${r.start}T00:00:00Z`).getUTCDay());
      expect([5, 6]).not.toContain(new Date(`${r.end}T00:00:00Z`).getUTCDay());
    }
    // Saving the schedule never writes a finish date either: it follows from the plan until the baseline.
    await commitSchedule(pm, id);
    expect((await row(id)).finishDate).toBeNull();
  });

  it("an event too soon is not ready: it says how late Go-Live is and offers to move the event", async () => {
    const id = await newProject("Too soon");
    await saveTimeline(pm, id, timeline({ ...SOON, eventFlexible: true }));
    const view = await computeScheduleView(pm, id);
    expect(view.feasibility!.fits).toBe(false);
    expect(view.event!.ready).toBe(false);
    expect(view.event!.spareDays!).toBeLessThan(0);
    expect(view.event!.goLiveDate! > SOON.eventStartDate).toBe(true);
    const extend = view.options.find((o) => o.id === "extend")!;
    expect(extend.title).toBe("Move the event later");
    expect(extend.description).toMatch(
      /Keep the plan as it is and move the event to the earliest date that fits: \d{4}-\d{2}-\d{2} - \d{4}-\d{2}-\d{2}, \d+ calendar days later/
    );
    expect(extend.changes[0].label).toMatch(
      /^Move the event to \d{4}-\d{2}-\d{2} - \d{4}-\d{2}-\d{2}/
    );
    // The other ways out (parallelize, defer, resources, remove the buffer) are still offered.
    expect(view.options.length).toBeGreaterThan(1);
  });

  it("applying 'move the event later' moves both dates by the same amount and the plan then fits; no finish is written", async () => {
    const id = await newProject("Move event");
    await saveTimeline(pm, id, timeline({ ...SOON, eventFlexible: true }));
    const before = await row(id);
    const view = await applyFeasibilityOption(pm, id, "extend");
    const after = await row(id);
    expect(day(after.eventStartDate)! > SOON.eventStartDate).toBe(true);
    expect(after.eventFinishDate!.getTime() - after.eventStartDate!.getTime()).toBe(
      before.eventFinishDate!.getTime() - before.eventStartDate!.getTime()
    );
    expect(after.finishDate).toBeNull();
    expect(view.feasibility!.fits).toBe(true);
    expect(view.event!.ready).toBe(true);
    // The smallest move that works: one calendar day less would not fit.
    const smaller = new Date(after.eventStartDate!.getTime() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    await saveTimeline(
      pm,
      id,
      timeline({
        eventStartDate: smaller,
        eventFinishDate: day(new Date(after.eventFinishDate!.getTime() - 86_400_000)),
      })
    );
    expect((await computeScheduleView(pm, id)).feasibility!.fits).toBe(false);
  });

  it("people without edit rights cannot apply an option", async () => {
    const id = await newProject("Option rights");
    await saveTimeline(pm, id, timeline(SOON));
    await expect(applyFeasibilityOption(member, id, "extend")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    expect(day((await row(id)).eventStartDate)).toBe(SOON.eventStartDate);
  });

  it("the buffer is a share of the work, not of the wait for a distant event", async () => {
    const near = await newProject("Buffer near");
    const far = await newProject("Buffer far");
    await saveTimeline(
      pm,
      near,
      timeline({ eventStartDate: "2027-12-05", eventFinishDate: "2027-12-06" })
    );
    await saveTimeline(
      pm,
      far,
      timeline({ eventStartDate: "2030-12-05", eventFinishDate: "2030-12-06" })
    );
    const a = (await computeScheduleView(pm, near)).feasibility!;
    const b = (await computeScheduleView(pm, far)).feasibility!;
    expect(b.criticalPathDays).toBe(a.criticalPathDays);
    expect(b.bufferDays).toBe(a.bufferDays);
    expect(b.bufferDays).toBeLessThan(b.criticalPathDays);
  });
});

describe("the first baseline freezes the finish", () => {
  it("writes the worked-out finish on the project, and the event can no longer be edited", async () => {
    const id = await newProject("Frozen");
    await saveTimeline(pm, id, timeline(FAR));
    await generateRaci(pm, id);
    const view = await commitSchedule(pm, id);
    const worked = view.event!.requestedFinish;
    expect((await row(id)).finishDate).toBeNull();

    await approveAndBaseline(pm, id);
    const p = await row(id);
    expect(day(p.finishDate)).toBe(worked);
    expect(p.status).toBe("BASELINED");
    // A fixed event has no finish target: tracking compares nothing against it. It is still frozen on the project.
    const tracking = await loadTracking(pm, id);
    expect(tracking.metrics.requestedFinish).toBeNull();
    expect(tracking.metrics.fixedDate).toBe(true);
    expect(tracking.metrics.forecastFinish! <= worked).toBe(true);
    await expect(saveTimeline(pm, id, timeline(SOON))).rejects.toBeInstanceOf(ForbiddenError);
    expect(day((await row(id)).eventStartDate)).toBe("2028-03-05");
    // Re-baselining keeps it.
    await rebaseline(pm, id, { reason: "Checking that the finish stays where it was frozen." });
    expect(day((await row(id)).finishDate)).toBe(worked);
  });

  it("after the baseline the finish is read from the project, not worked out again from the plan", async () => {
    const id = await newProject("Frozen read");
    await saveTimeline(pm, id, timeline(FAR));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    await approveAndBaseline(pm, id);
    const frozen = day((await row(id)).finishDate)!;
    // Move the stored finish: the schedule is now held to THAT date, which is what freezing means.
    await prisma.project.update({
      where: { id },
      data: { finishDate: new Date("2029-06-30T00:00:00Z") },
    });
    const view = await computeScheduleView(pm, id);
    expect(view.feasibility!.requestedFinish).toBe("2029-06-30");
    expect(view.event!.requestedFinish).toBe("2029-06-30");
    expect(frozen).not.toBe("2029-06-30");
  });

  it("an event the plan cannot meet needs a written acknowledgement, as a missed finish always did", async () => {
    const id = await newProject("Late baseline");
    await saveTimeline(pm, id, timeline(SOON));
    await generateRaci(pm, id);
    await commitSchedule(pm, id);
    await expect(approveAndBaseline(pm, id)).rejects.toThrow(/misses the requested finish/);
    await approveAndBaseline(pm, id, {
      acknowledgementReason:
        "The event date is fixed and the sponsor accepts the late preparation.",
    });
    expect((await row(id)).status).toBe("BASELINED");
  });
});
