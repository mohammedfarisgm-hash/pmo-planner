import { describe, expect, it } from "vitest";
import { createCalendar, fitToWindow, schedulePlan, type SchedActivity } from "@/lib/scheduler";
import { a, dep, gate, rng } from "../../helpers/sched";

/**
 * Phase 10 performance budget: a plan of 1,000 activities is scheduled (and fitted to its window, which re-schedules
 * several times) in under 1 second. The plan is shaped like a real one: workstreams of summaries holding tasks, finish-to-
 * start chains inside a summary, links between workstreams, a few other link types with lags, and gates.
 */
export function bigPlan(n: number, seed = 7): SchedActivity[] {
  const r = rng(seed);
  const out: SchedActivity[] = [];
  const streams = 10;
  const perStream = Math.floor(n / streams);
  let last: string | null = null;
  for (let s = 0; s < streams; s++) {
    const ws = `w${s}`;
    let prev: string | null = null;
    for (let i = 0; i < perStream; i++) {
      const id = `t${s}-${i}`;
      const deps = [];
      if (prev) deps.push(dep(prev));
      // cross-stream and back-reaching links (always to something earlier: no cycles)
      if (i > 5 && r.chance(0.3)) deps.push(dep(`t${r.int(0, s)}-${r.int(0, Math.max(0, i - 3))}`));
      if (i > 8 && r.chance(0.1))
        deps.push(
          dep(`t${s}-${r.int(0, i - 4)}`, r.pick(["SS", "FF", "FS"] as const), r.int(0, 3))
        );
      out.push(
        i % 50 === 49
          ? gate(id, deps, { workstreamId: ws })
          : a(id, r.int(1, 8), deps, { workstreamId: ws, durationO: 1, durationP: 12 })
      );
      prev = id;
      last = id;
    }
  }
  out.push(gate("end", last ? [dep(last)] : []));
  return out;
}

describe("scheduling at scale", () => {
  const cal = createCalendar({ weekendDays: [5, 6], holidays: ["2027-03-09", "2027-04-04"] });
  const plan = bigPlan(1000);

  it("the plan has 1,000 activities", () => {
    expect(plan.length).toBeGreaterThanOrEqual(1000);
  });

  it("schedulePlan on 1,000 activities takes under 1 second", () => {
    const t0 = performance.now();
    const r = schedulePlan(plan, { calendar: cal, startDay: "2027-04-18", basis: "PERT" });
    const ms = performance.now() - t0;
    expect(r.activities.length).toBe(plan.length);
    expect(ms, `schedulePlan took ${Math.round(ms)} ms`).toBeLessThan(1000);
  });

  it("fitToWindow (several schedules inside) on 1,000 activities takes under 1 second", () => {
    const t0 = performance.now();
    const f = fitToWindow({
      activities: plan,
      calendar: cal,
      startDay: "2027-04-18",
      finishDay: "2030-12-30",
      bufferPct: 15,
      basis: "PERT",
    });
    const ms = performance.now() - t0;
    expect(f.schedule.activities.length).toBe(plan.length);
    expect(ms, `fitToWindow took ${Math.round(ms)} ms`).toBeLessThan(1000);
  });
});
