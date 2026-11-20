import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan } from "@/server/wizard";
import { addMissingOwnerRoles, generateStakeholders } from "@/server/stakeholders";
import { generateCommsPlan, generateRaci, generateRiskRegister } from "@/server/governance";
import { commitSchedule, computeScheduleView, saveTimeline } from "@/server/schedule";
import { approveAndBaseline, loadBaselineReadiness } from "@/server/baseline";
import { loadTracking } from "@/server/tracking";
import { preparationCountedFrom } from "@/lib/progress/feasibility-text";
import { fixToday, resetClock } from "@/lib/clock";
import { resetRateLimits } from "@/lib/ai/rate-limit";

// Test run 4 was GREEN when it was baselined and RED on the dashboard the same day, because its earliest start (Sun 1 Nov
// 2026) was already two working days in the past. Work cannot begin in the past: Step 5, Step 6, the baseline readiness check
// and the dashboard all count from TODAY, and the first baseline starts from it.
const tag = `sp${Date.now()}`;
const originalProvider = process.env.AI_DEFAULT_PROVIDER;
let orgId = "";
let pm: Actor;
let id = "";
const START = "2026-11-01"; // a Sunday
const TODAY = "2026-11-03"; // the Tuesday after: Sunday and Monday have gone
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

beforeAll(async () => {
  process.env.AI_DEFAULT_PROVIDER = "none";
  fixToday(TODAY);
  resetRateLimits();
  const { organization, user } = await signupOrganization({
    name: "sppm",
    email: `sppm-${tag}@example.test`,
    password: "password123",
    organizationName: `sp ${tag}`,
  });
  orgId = organization.id;
  pm = { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
  id = (
    await createProjectFromIntake(pm, {
      name: "Start in the past",
      description:
        "Two-day partner conference for 300 attendees with venue, agenda and registration.",
      type: "EVENT_CONFERENCE",
      currency: "USD",
      scale: "MEDIUM",
      pmPosition: "Project Manager",
    })
  ).id;
  await generatePlan(pm, id);
  await generateStakeholders(pm, id);
  await addMissingOwnerRoles(pm, id);
  await saveTimeline(pm, id, {
    startDate: START,
    calendarId: null,
    bufferPct: 10,
    basis: "MOST_LIKELY",
    eventStartDate: "2027-02-04",
    eventFinishDate: "2027-02-05",
    eventFlexible: false,
  } as never);
}, 240_000);

afterAll(async () => {
  resetClock();
  if (originalProvider === undefined) delete process.env.AI_DEFAULT_PROVIDER;
  else process.env.AI_DEFAULT_PROVIDER = originalProvider;
  await prisma.project.deleteMany({ where: { organizationId: orgId } });
  await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("an earliest start that has passed", () => {
  it("Step 6 counts from today, and says so", async () => {
    const view = await computeScheduleView(pm, id);
    expect(view.startPassed).toEqual({ earliestStart: START, countedFrom: TODAY });
    expect(view.feasibility!.startDay).toBe(TODAY);
    // The preparation needs the same 56 working days; the 2 that have gone are not available any more (not 69, 67).
    expect(view.feasibility!.preparation).toEqual({
      neededDays: 56,
      neededWithContingencyDays: 62,
      availableDays: 67,
    });
    expect(view.feasibility!.fits).toBe(true);
  });

  it("a start that has not passed is left as it is, with no note", async () => {
    const other = (
      await createProjectFromIntake(pm, {
        name: "Start in the future",
        description:
          "Two-day partner conference for 300 attendees with venue, agenda and registration.",
        type: "EVENT_CONFERENCE",
        currency: "USD",
        scale: "MEDIUM",
        pmPosition: "Project Manager",
      })
    ).id;
    await generatePlan(pm, other);
    await saveTimeline(pm, other, {
      startDate: "2026-11-08",
      calendarId: null,
      bufferPct: 10,
      basis: "MOST_LIKELY",
      eventStartDate: "2027-02-04",
      eventFinishDate: "2027-02-05",
      eventFlexible: false,
    } as never);
    const view = await computeScheduleView(pm, other);
    expect(view.startPassed).toBeNull();
    expect(view.feasibility!.startDay).toBe("2026-11-08");
    expect(view.feasibility!.preparation!.availableDays).toBe(64);
  });

  it("the saved schedule starts today: nothing is planned in the past", async () => {
    await commitSchedule(pm, id);
    const acts = await prisma.activity.findMany({ where: { projectId: id } });
    for (const a of acts) {
      expect(day(a.plannedStart)! >= TODAY, `${a.name} starts ${day(a.plannedStart)}`).toBe(true);
    }
    expect(day(acts.find((a) => a.name === "Project Charter")!.plannedStart)).toBe(TODAY);
  });

  it("the baseline and the dashboard show the same figures the same day, and the state is not RED", async () => {
    await generateRaci(pm, id);
    await generateRiskRegister(pm, id);
    await generateCommsPlan(pm, id);
    const ready = await loadBaselineReadiness(pm, id);
    expect(ready.blockers.map((b) => b.message)).toEqual([]);
    await approveAndBaseline(pm, id);

    const t = await loadTracking(pm, id);
    expect(t.metrics.preparation).toEqual({
      neededDays: 56,
      neededWithContingencyDays: 62,
      availableDays: 67,
    });
    expect(t.metrics.rag).toBe("GREEN");
    expect(t.metrics.ragReasons).toEqual([]);
    // The view says which day the plan starts on, so the dashboard can say where the figures are counted from.
    expect(t.startDay).toBe(START);
    expect(preparationCountedFrom(t.startDay, t.today)).toEqual({ day: TODAY, fromToday: true });
    // Nothing has moved on baseline day: no overdue work and no re-plan waiting for a decision.
    expect(t.overdue).toHaveLength(0);
    expect(t.replan?.changes ?? []).toHaveLength(0);
  });

  it("a day later the preparation is still counted from today: the work is the same, one day less is available", async () => {
    fixToday("2026-11-04"); // Wednesday: nothing was started
    try {
      const t = await loadTracking(pm, id);
      expect(t.metrics.preparation).toEqual({
        neededDays: 56,
        neededWithContingencyDays: 62,
        availableDays: 66,
      });
      expect(preparationCountedFrom(t.startDay, t.today)).toEqual({
        day: "2026-11-04",
        fromToday: true,
      });
    } finally {
      fixToday(TODAY);
    }
  });

  it("seen from before the start, the figures are the whole count and it is counted from the start, not from that day", async () => {
    // The dashboard once said "Counted from today" three days before a project's start, beside figures counted from the
    // start. Seen from the Thursday before its Sunday start, this plan has every working day from the start still to come
    // (two more than on baseline day, when Sunday and Monday had gone), and the day to name is the start.
    fixToday("2026-10-29");
    try {
      const t = await loadTracking(pm, id);
      expect(t.metrics.preparation!.availableDays).toBe(69);
      expect(t.startDay).toBe(START);
      expect(preparationCountedFrom(t.startDay, t.today)).toEqual({ day: START, fromToday: false });
    } finally {
      fixToday(TODAY);
    }
  });

  it("a week on with nothing started, the state follows the spare days, not the schedule performance", async () => {
    fixToday("2026-11-12"); // six working days after the baseline: planned value exists, nothing is done
    try {
      const t = await loadTracking(pm, id);
      expect(t.metrics.spi).toBe(0); // the index is shown ...
      expect(t.metrics.rag).not.toBe("RED"); // ... but a fixed event is not called off track because of it
      expect(t.metrics.ragReasons.join(" ")).not.toContain("Schedule performance");
      // What does matter is said: the preparation still fits, with fewer spare days.
      expect(t.metrics.eventAtRiskDays).toBe(0);
      expect(t.metrics.preparation!.availableDays - t.metrics.preparation!.neededDays).toBeLessThan(
        11
      );
    } finally {
      fixToday(TODAY);
    }
  });
});
