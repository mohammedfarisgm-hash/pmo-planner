import { describe, expect, it } from "vitest";
import { MAX_EVENT_DAYS, syncExecutionActivities } from "@/lib/plan/execution";
import { hasErrors, validatePlan } from "@/lib/plan/ops";
import { GATE_KEYS, STANDARD_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { templatePlan } from "@/lib/plan/templates";
import type { Plan } from "@/lib/plan/types";
import { afterGoLive } from "@/lib/scheduler";

const base = (type = "CUSTOM") => ensureStandardItems(templatePlan(type));
const days = (p: Plan) =>
  p.activities
    .filter((a) => a.eventDay)
    .map((a) => a.eventDay)
    .sort();
const goLive = (p: Plan) => p.activities.find((a) => a.standardKey === GATE_KEYS.golive)!;

describe("execution activities: one 'Execute Day N' per event day", () => {
  it("a plan with nothing after Go-Live gets one activity per event day, numbered, after Go-Live Approval", () => {
    const r = syncExecutionActivities(base(), 3);
    expect(days(r.plan)).toEqual([1, 2, 3]);
    expect(r.added).toEqual(["Execute Day 1", "Execute Day 2", "Execute Day 3"]);
    for (const a of r.plan.activities.filter((x) => x.eventDay)) {
      expect(a.name).toBe(`Execute Day ${a.eventDay}`);
      expect(a.dependencies).toEqual([
        { predecessorId: goLive(r.plan).id, type: "FS", lagDays: 0 },
      ]);
      expect(a.standardKey).toBeNull();
      expect(a.isGate).toBe(false);
      expect(a.durationM).toBe(1);
    }
  });

  it("the closing items wait for them, and the plan still has every standard item and gate", () => {
    const r = syncExecutionActivities(base(), 2);
    const exec = r.plan.activities.filter((a) => a.eventDay).map((a) => a.id);
    for (const key of ["LESSONS_LEARNED", "FORMAL_CLOSURE"]) {
      const closer = r.plan.activities.find((a) => a.standardKey === key)!;
      for (const id of exec) expect(closer.dependencies.map((d) => d.predecessorId)).toContain(id);
    }
    for (const key of STANDARD_KEYS)
      expect(r.plan.activities.some((a) => a.standardKey === key)).toBe(true);
    expect(hasErrors(validatePlan(r.plan, STANDARD_KEYS))).toBe(false);
    // They come after Go-Live: they are what the scheduler holds to the event.
    const after = afterGoLive(
      r.plan.activities.map((a) => ({ id: a.id, dependencies: a.dependencies })),
      goLive(r.plan).id
    );
    for (const id of exec) expect(after.has(id)).toBe(true);
  });

  it("works for every built-in template, and still passes the standard-items check", () => {
    for (const type of PROJECT_TYPES) {
      const own = base(type);
      const r = syncExecutionActivities(own, 2);
      // A template with execution days of its own gets them kept in line; one with delivery work of its own is left alone
      // (that is its execution); one with neither gets the days added.
      const hasDays = own.activities.some((a) => a.eventDay);
      const hasDelivery = own.activities.some(
        (a) =>
          a.processGroup === "EXECUTING" &&
          !a.standardKey &&
          !a.isGate &&
          a.dependencies.some((d) => d.predecessorId === goLive(own).id)
      );
      if (hasDays || !hasDelivery) expect(days(r.plan), type).toEqual([1, 2]);
      else expect(r.plan, type).toBe(own);
      expect(hasErrors(validatePlan(r.plan, STANDARD_KEYS)), type).toBe(false);
    }
  });

  it("is idempotent: syncing again changes nothing", () => {
    const once = syncExecutionActivities(base(), 3);
    const twice = syncExecutionActivities(once.plan, 3);
    expect(twice.added).toEqual([]);
    expect(twice.removed).toEqual([]);
    expect(twice.plan).toBe(once.plan);
  });

  it("a longer event adds the missing days, a shorter one removes the last days and the links to them", () => {
    const three = syncExecutionActivities(base(), 3).plan;
    const five = syncExecutionActivities(three, 5);
    expect(days(five.plan)).toEqual([1, 2, 3, 4, 5]);
    expect(five.added).toEqual(["Execute Day 4", "Execute Day 5"]);
    const two = syncExecutionActivities(five.plan, 2);
    expect(days(two.plan)).toEqual([1, 2]);
    expect(two.removed).toEqual(["Execute Day 3", "Execute Day 4", "Execute Day 5"]);
    const ids = new Set(two.plan.activities.map((a) => a.id));
    for (const a of two.plan.activities)
      for (const d of a.dependencies) expect(ids.has(d.predecessorId)).toBe(true);
    expect(hasErrors(validatePlan(two.plan, STANDARD_KEYS))).toBe(false);
  });

  it("no event (0 days) removes them all", () => {
    const withDays = syncExecutionActivities(base(), 2).plan;
    const none = syncExecutionActivities(withDays, 0);
    expect(days(none.plan)).toEqual([]);
    expect(none.plan.activities.length).toBe(base().activities.length);
  });

  it("delivery work the user wrote after Go-Live is the execution: nothing is added next to it", () => {
    const plan = base();
    const gl = goLive(plan);
    const ws = plan.workstreams[0].id;
    const own = {
      ...plan.activities.find((a) => a.standardKey === "LESSONS_LEARNED")!,
      id: "own-1",
      name: "Run the conference",
      standardKey: null,
      isGate: false,
      processGroup: "EXECUTING" as const,
      eventDay: null,
      workstreamId: ws,
      dependencies: [{ predecessorId: gl.id, type: "FS" as const, lagDays: 0 }],
    };
    const mine: Plan = { ...plan, activities: [...plan.activities, own] };
    const r = syncExecutionActivities(mine, 3);
    expect(r.added).toEqual([]);
    expect(r.plan).toBe(mine);
  });

  it("never touches the user's own activities when it removes days", () => {
    const withDays = syncExecutionActivities(base(), 3).plan;
    const own = withDays.activities.filter((a) => !a.eventDay).map((a) => a.name);
    const r = syncExecutionActivities(withDays, 1);
    expect(r.plan.activities.filter((a) => !a.eventDay).map((a) => a.name)).toEqual(own);
  });

  it("a plan without a Go-Live Approval is left alone", () => {
    const plan = base();
    const gl = goLive(plan);
    const stripped: Plan = {
      ...plan,
      activities: plan.activities.filter((a) => a.id !== gl.id),
    };
    expect(syncExecutionActivities(stripped, 2).plan).toBe(stripped);
  });

  it("caps the number of days at the maximum", () => {
    const r = syncExecutionActivities(base(), MAX_EVENT_DAYS + 40);
    expect(days(r.plan)).toHaveLength(MAX_EVENT_DAYS);
  });

  it("a one-day go-live can be named differently", () => {
    const r = syncExecutionActivities(base("CUSTOM"), 1, () => "Go-live day");
    expect(r.added).toEqual(["Go-live day"]);
    expect(r.plan.activities.find((a) => a.eventDay === 1)!.name).toBe("Go-live day");
  });
});
