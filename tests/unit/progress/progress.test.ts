import { afterEach, describe, expect, it, vi } from "vitest";
import { fixToday, resetClock, setClock, todayDay } from "@/lib/clock";
import { createCalendar } from "@/lib/scheduler";
import {
  dueThisWeek,
  earnedValue,
  MIN_PV_FOR_SPI,
  overdueActivities,
  ragStatus,
  ragThresholdsError,
  rollupPercent,
  upcomingMilestones,
  type TrackedActivity,
} from "@/lib/progress/metrics";
import { hasStarted, normalizeProgress, type ProgressContext } from "@/lib/progress/rules";

const cal = createCalendar(); // Sunday-to-Thursday week

describe("clock", () => {
  afterEach(() => {
    resetClock();
    delete process.env.APP_FIXED_TODAY;
    vi.unstubAllEnvs();
  });
  it("can be fixed, so 'today' is deterministic", () => {
    fixToday("2027-06-15");
    expect(todayDay()).toBe("2027-06-15");
  });
  it("accepts any clock function, and the environment as a fallback", () => {
    setClock(() => new Date("2030-01-02T23:59:00Z"));
    expect(todayDay()).toBe("2030-01-02"); // UTC, never local time
    resetClock();
    process.env.APP_FIXED_TODAY = "2028-02-29";
    expect(todayDay()).toBe("2028-02-29");
  });
  it("rejects a malformed day", () => {
    expect(() => fixToday("tomorrow")).toThrow();
  });
  it("falls back to the real date", () => {
    expect(todayDay()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

const ctx = (over: Partial<ProgressContext> = {}): ProgressContext => ({
  today: "2027-03-15",
  isEvent: false,
  current: { status: "NOT_STARTED", percentComplete: 0, actualStart: null, actualFinish: null },
  ...over,
});

describe("normalizeProgress", () => {
  const ok = (r: ReturnType<typeof normalizeProgress>) => {
    if (!r.ok) throw new Error(r.error);
    return r;
  };
  it("done means 100% with a finish date (default today)", () => {
    const r = ok(normalizeProgress({ status: "DONE", percentComplete: 40 }, ctx()));
    expect(r.value).toEqual({
      status: "DONE",
      percentComplete: 100,
      actualStart: "2027-03-15",
      actualFinish: "2027-03-15",
    });
    expect(r.adjustments.length).toBeGreaterThan(0);
  });
  it("100% means done", () => {
    expect(
      ok(normalizeProgress({ status: "IN_PROGRESS", percentComplete: 100 }, ctx())).value.status
    ).toBe("DONE");
  });
  it("in progress starts today by default and keeps a stored start", () => {
    expect(
      ok(normalizeProgress({ status: "IN_PROGRESS", percentComplete: 20 }, ctx())).value.actualStart
    ).toBe("2027-03-15");
    const kept = ctx({
      current: {
        status: "IN_PROGRESS",
        percentComplete: 10,
        actualStart: "2027-03-08",
        actualFinish: null,
      },
    });
    expect(
      ok(normalizeProgress({ status: "IN_PROGRESS", percentComplete: 30 }, kept)).value.actualStart
    ).toBe("2027-03-08");
  });
  it("not started clears everything, and progress above 0% starts it", () => {
    const cleared = ok(
      normalizeProgress(
        {
          status: "NOT_STARTED",
          percentComplete: 0,
          actualStart: "2027-03-08",
          actualFinish: "2027-03-09",
        },
        ctx()
      )
    );
    expect(cleared.value).toMatchObject({ actualStart: null, actualFinish: null });
    expect(
      ok(normalizeProgress({ status: "NOT_STARTED", percentComplete: 25 }, ctx())).value.status
    ).toBe("IN_PROGRESS");
  });
  it("reopening done work clears its finish date", () => {
    const done = ctx({
      current: {
        status: "DONE",
        percentComplete: 100,
        actualStart: "2027-03-08",
        actualFinish: "2027-03-10",
      },
    });
    const r = ok(
      normalizeProgress(
        { status: "IN_PROGRESS", percentComplete: 80, actualStart: "2027-03-08" },
        done
      )
    );
    expect(r.value).toMatchObject({ status: "IN_PROGRESS", actualFinish: null });
  });
  it("blocked work that never began stays unstarted", () => {
    const r = ok(normalizeProgress({ status: "BLOCKED", percentComplete: 0 }, ctx()));
    expect(r.value.actualStart).toBeNull();
    expect(hasStarted(r.value)).toBe(false);
    expect(hasStarted({ ...r.value, percentComplete: 10, actualStart: "2027-03-09" })).toBe(true);
  });
  it("never describes the future or an impossible span", () => {
    expect(
      normalizeProgress(
        { status: "IN_PROGRESS", percentComplete: 10, actualStart: "2027-03-16" },
        ctx()
      )
    ).toMatchObject({
      ok: false,
    });
    expect(
      normalizeProgress(
        {
          status: "DONE",
          percentComplete: 100,
          actualStart: "2027-03-12",
          actualFinish: "2027-03-09",
        },
        ctx()
      )
    ).toMatchObject({ ok: false, error: expect.stringContaining("before the start") });
    expect(normalizeProgress({ status: "IN_PROGRESS", percentComplete: 101 }, ctx())).toMatchObject(
      { ok: false }
    );
    expect(normalizeProgress({ status: "IN_PROGRESS", percentComplete: 1.5 }, ctx())).toMatchObject(
      { ok: false }
    );
    expect(
      normalizeProgress({ status: "DONE", percentComplete: 100, actualFinish: "2027-02-30" }, ctx())
    ).toMatchObject({
      ok: false,
    });
  });
  it("a milestone is done or not", () => {
    const e = ctx({ isEvent: true });
    expect(normalizeProgress({ status: "IN_PROGRESS", percentComplete: 50 }, e)).toMatchObject({
      ok: false,
    });
    expect(normalizeProgress({ status: "IN_PROGRESS", percentComplete: 0 }, e)).toMatchObject({
      ok: false,
    });
    expect(ok(normalizeProgress({ status: "DONE", percentComplete: 100 }, e)).value.status).toBe(
      "DONE"
    );
  });
});

const t = (id: string, over: Partial<TrackedActivity> = {}): TrackedActivity => ({
  id,
  wbsCode: id,
  name: `Activity ${id}`,
  parentId: null,
  workstreamId: "w1",
  isMilestone: false,
  isGate: false,
  status: "NOT_STARTED",
  percentComplete: 0,
  plannedStart: null,
  plannedFinish: null,
  baselineStart: null,
  baselineFinish: null,
  assigneeId: null,
  ...over,
});

describe("earned value and SPI", () => {
  // Baseline: A Sun 7 - Thu 11 (5 working days), B Sun 14 - Thu 18 (5 days).
  const acts = (a: Partial<TrackedActivity>, b: Partial<TrackedActivity> = {}) => [
    t("A", { baselineStart: "2027-03-07", baselineFinish: "2027-03-11", ...a }),
    t("B", { baselineStart: "2027-03-14", baselineFinish: "2027-03-18", ...b }),
  ];
  it("is null before anything was planned to happen", () => {
    expect(earnedValue(acts({}), cal, "2027-03-07").spi).toBeNull();
  });
  it("is 1 when the work done matches the work planned", () => {
    // By Mon 14 the baseline planned all 5 days of A.
    const ev = earnedValue(acts({ percentComplete: 100, status: "DONE" }), cal, "2027-03-14");
    expect(ev).toMatchObject({ pv: 5, ev: 5, spi: 1 });
  });
  it("is below 1 when behind and above 1 when ahead", () => {
    expect(earnedValue(acts({ percentComplete: 40 }), cal, "2027-03-14").spi).toBeCloseTo(0.4);
    expect(
      earnedValue(acts({ percentComplete: 100 }, { percentComplete: 60 }), cal, "2027-03-14").spi
    ).toBeCloseTo(1.6);
  });
  it("counts only whole baseline working days before today and caps at the activity's size", () => {
    expect(earnedValue(acts({}), cal, "2027-03-09").pv).toBe(2); // Sun, Mon
    expect(earnedValue(acts({}), cal, "2027-12-01").pv).toBe(10);
  });
  it("gives milestones and groups no weight of their own", () => {
    const list = [
      t("G"),
      t("A", { parentId: "G", baselineStart: "2027-03-07", baselineFinish: "2027-03-11" }),
      t("M", { isMilestone: true, baselineStart: "2027-03-11", baselineFinish: "2027-03-11" }),
    ];
    expect(earnedValue(list, cal, "2027-03-14").pv).toBe(5);
  });
});

describe("RAG", () => {
  const base = {
    spi: 1,
    forecastFinish: "2027-06-01",
    baselineFinish: "2027-06-01",
    requestedFinish: "2027-06-30",
    amberPct: 95,
    redPct: 85,
  };
  it("is green when on track", () => expect(ragStatus(base).rag).toBe("GREEN"));
  it("is amber when SPI dips below the amber threshold or the forecast passes the baseline", () => {
    expect(ragStatus({ ...base, spi: 0.9 }).rag).toBe("AMBER");
    expect(ragStatus({ ...base, forecastFinish: "2027-06-10" }).rag).toBe("AMBER");
  });
  // A forecast beyond the baseline: the project really is slipping.
  const slipping = { ...base, forecastFinish: "2027-06-08" };
  it("is red when SPI is below the red threshold (and the forecast has slipped) or the forecast passes the requested finish", () => {
    expect(ragStatus({ ...slipping, spi: 0.8 }).rag).toBe("RED");
    expect(ragStatus({ ...base, forecastFinish: "2027-07-01" }).rag).toBe("RED");
  });
  it("uses the organization's thresholds", () => {
    expect(ragStatus({ ...base, spi: 0.9, amberPct: 90, redPct: 80 }).rag).toBe("GREEN");
    expect(ragStatus({ ...slipping, spi: 0.9, amberPct: 99, redPct: 91 }).rag).toBe("RED");
  });
  it("has no SPI before work was due, and says why it is not green", () => {
    expect(ragStatus({ ...base, spi: null }).rag).toBe("GREEN");
    expect(ragStatus({ ...base, spi: 0.8 }).reasons[0]).toContain("0.80");
  });

  describe("the headline stays honest", () => {
    it("the SPI says nothing while the planned value is tiny (two days in, nothing is due)", () => {
      expect(ragStatus({ ...base, spi: 0, pv: 2 }).rag).toBe("GREEN");
      expect(ragStatus({ ...base, spi: 0, pv: MIN_PV_FOR_SPI - 1 }).reasons).toEqual([]);
      // From the minimum planned value on it counts again.
      expect(ragStatus({ ...slipping, spi: 0, pv: MIN_PV_FOR_SPI }).rag).toBe("RED");
      // A call that gives no planned value keeps the SPI (older callers).
      expect(ragStatus({ ...slipping, spi: 0 }).rag).toBe("RED");
    });
    it("a low SPI is never 'off track' while the forecast is on the baseline: amber, and it says so", () => {
      const r = ragStatus({ ...base, spi: 0.4, pv: 20 });
      expect(r.rag).toBe("AMBER");
      expect(r.reasons.join(" ")).toContain("still on the baseline");
      // The forecast earlier than the baseline is on the baseline too.
      expect(ragStatus({ ...base, forecastFinish: "2027-05-20", spi: 0.4, pv: 20 }).rag).toBe(
        "AMBER"
      );
      // No forecast to compare with: the SPI speaks for itself.
      expect(ragStatus({ ...base, forecastFinish: null, spi: 0.4, pv: 20 }).rag).toBe("RED");
    });
    it("for a fixed event the SPI never decides the state; the forecast against the event does", () => {
      const fixed = { ...base, requestedFinish: null, fixedEvent: true, spi: 0, pv: 30 };
      expect(ragStatus(fixed).rag).toBe("GREEN");
      expect(ragStatus({ ...fixed, eventAtRiskDays: 2 }).rag).toBe("RED");
      expect(
        ragStatus({ ...fixed, contingencyShort: { spareDays: 1, neededDays: 4, shortDays: 3 } }).rag
      ).toBe("AMBER");
      expect(ragStatus({ ...fixed, forecastFinish: "2027-06-08" }).rag).toBe("AMBER");
    });
  });
  it("validates thresholds", () => {
    expect(ragThresholdsError(95, 85)).toBeNull();
    expect(ragThresholdsError(85, 95)).not.toBeNull();
    expect(ragThresholdsError(95, 95)).not.toBeNull();
    expect(ragThresholdsError(95.5, 85)).not.toBeNull();
    expect(ragThresholdsError(0, -1)).not.toBeNull();
  });
});

describe("lists", () => {
  const list = [
    t("late", { plannedFinish: "2027-03-10", status: "IN_PROGRESS" }),
    t("later", { plannedFinish: "2027-03-12" }),
    t("doneLate", { plannedFinish: "2027-03-01", status: "DONE", percentComplete: 100 }),
    t("today", { plannedFinish: "2027-03-15" }),
    t("soon", { plannedFinish: "2027-03-21" }),
    t("far", { plannedFinish: "2027-04-21" }),
    t("gate", { isGate: true, plannedFinish: "2027-03-30" }),
    t("ms", { isMilestone: true, plannedFinish: "2027-03-20" }),
    t("G"),
    t("child", { parentId: "G", plannedFinish: "2027-03-01" }),
  ];
  it("overdue = planned to finish before today and not done, oldest first, leaves only", () => {
    expect(overdueActivities(list, "2027-03-15").map((a) => a.id)).toEqual([
      "child",
      "late",
      "later",
    ]);
  });
  it("due this week = today through the next six days", () => {
    expect(dueThisWeek(list, "2027-03-15").map((a) => a.id)).toEqual(["today", "ms", "soon"]);
  });
  it("upcoming milestones and gates, soonest first", () => {
    expect(upcomingMilestones(list, "2027-03-15").map((a) => a.id)).toEqual(["ms", "gate"]);
    expect(upcomingMilestones(list, "2027-03-15", 1)).toHaveLength(1);
  });
});

describe("rollup", () => {
  const list = [
    t("G"),
    t("a", {
      parentId: "G",
      workstreamId: "w1",
      percentComplete: 100,
      baselineStart: "2027-03-07",
      baselineFinish: "2027-03-07",
    }),
    t("b", {
      parentId: "G",
      workstreamId: "w1",
      percentComplete: 0,
      baselineStart: "2027-03-08",
      baselineFinish: "2027-03-11",
    }),
    t("c", {
      workstreamId: "w2",
      percentComplete: 50,
      baselineStart: "2027-03-07",
      baselineFinish: "2027-03-08",
    }),
  ];
  it("weights by baseline working days", () => {
    const r = rollupPercent(list, cal);
    expect(r.byActivity.G).toBe(20); // 1 day done, 4 days not
    expect(r.byWorkstream).toEqual({ w1: 20, w2: 50 });
    expect(r.overall).toBe(Math.round((100 * 1 + 0 * 4 + 50 * 2) / 7));
  });
  it("is zero for an empty plan", () => {
    expect(rollupPercent([], cal).overall).toBe(0);
  });
});
