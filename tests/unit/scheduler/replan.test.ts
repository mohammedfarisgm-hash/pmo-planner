import { describe, expect, it } from "vitest";
import {
  createCalendar,
  detectConflicts,
  diffSchedules,
  fitToWindow,
  schedulePlan,
  type PreviousDates,
  type SchedActivity,
} from "@/lib/scheduler";
import { a, dep, gate } from "../../helpers/sched";

const cal = createCalendar();
const START = "2027-03-07";
const run = (acts: SchedActivity[]) => schedulePlan(acts, { calendar: cal, startDay: START });
const snapshot = (acts: SchedActivity[]): Record<string, PreviousDates> => {
  const r = run(acts);
  return Object.fromEntries(
    r.activities.map((x) => [x.id, { start: x.start, finish: x.finish, isCritical: x.isCritical }])
  );
};

describe("diffSchedules", () => {
  const base = () => [a("A", 3), a("B", 2, [dep("A")]), a("C", 1)];

  it("reports nothing when nothing changed", () => {
    const acts = base();
    expect(
      diffSchedules({ previous: snapshot(acts), next: run(acts), activities: acts, calendar: cal })
    ).toEqual([]);
  });

  it("highlights activities that moved, with the shift in WORKING days", () => {
    const before = snapshot(base());
    const changed = [a("A", 6), a("B", 2, [dep("A")]), a("C", 1)];
    const diff = diffSchedules({
      previous: before,
      next: run(changed),
      activities: changed,
      calendar: cal,
    });
    const byId = Object.fromEntries(diff.map((d) => [d.id, d]));
    expect(byId.A.kinds).toContain("resized");
    expect(byId.B.kinds).toContain("moved");
    expect(byId.B.startShiftDays).toBe(3);
    expect(byId.B.finishShiftDays).toBe(3);
    expect(byId.C).toBeUndefined();
  });

  it("counts a move across a weekend as working days, not calendar days", () => {
    const before = snapshot([a("A", 5), a("B", 1, [dep("A")])]);
    const after = [a("A", 6), a("B", 1, [dep("A")])];
    const d = diffSchedules({
      previous: before,
      next: run(after),
      activities: after,
      calendar: cal,
    }).find((x) => x.id === "B")!;
    expect(d.finishShiftDays).toBe(1);
  });

  it("flags activities that became or stopped being critical", () => {
    const acts = [a("A", 5), a("B", 2)];
    const before = snapshot(acts);
    const changed = [a("A", 2), a("B", 5)];
    const diff = diffSchedules({
      previous: before,
      next: run(changed),
      activities: changed,
      calendar: cal,
    });
    const byId = Object.fromEntries(diff.map((d) => [d.id, d]));
    expect(byId.A.kinds).toContain("no_longer_critical");
    expect(byId.B.kinds).toContain("became_critical");
  });

  it("reports added and removed activities", () => {
    const before = snapshot(base());
    const next = [a("A", 3), a("B", 2, [dep("A")]), a("D", 4)];
    const diff = diffSchedules({
      previous: before,
      next: run(next),
      activities: next,
      calendar: cal,
    });
    expect(diff.find((d) => d.id === "D")).toMatchObject({ kinds: ["added"], before: null });
    expect(diff.find((d) => d.id === "C")).toMatchObject({ kinds: ["removed"], after: null });
  });
});

describe("detectConflicts", () => {
  const acts = [a("A", 5), gate("G", [dep("A")]), a("B", 5, [dep("G")]), gate("G2", [dep("B")])];
  const fit = (windowEnd: string) =>
    fitToWindow({
      activities: acts,
      calendar: cal,
      startDay: START,
      finishDay: windowEnd,
      bufferPct: 0,
      basis: "MOST_LIKELY",
    });

  it("raises nothing for a plan that fits", () => {
    const f = fit("2027-06-01");
    expect(
      detectConflicts({
        next: f.schedule,
        activities: acts,
        feasibility: f.feasibility,
        calendar: cal,
      })
    ).toEqual([]);
  });

  it("flags a finish at risk, with the numbers, and negative float on the activities that cannot make it", () => {
    const f = fit("2027-03-11"); // 5 working days; the plan needs 10
    const c = detectConflicts({
      next: f.schedule,
      activities: acts,
      feasibility: f.feasibility,
      calendar: cal,
    });
    const risk = c.find((x) => x.kind === "finish_at_risk")!;
    expect(risk.severity).toBe("error");
    expect(risk.message).toContain("10 working days");
    expect(risk.message).toContain("5");
    const neg = c.find((x) => x.kind === "negative_float")!;
    expect(neg.activityIds).toEqual(expect.arrayContaining(["A", "B"]));
  });

  it("flags milestones and gates that slipped later than before", () => {
    const f = fit("2027-06-01");
    const previous: Record<string, PreviousDates> = {
      G: { start: "2027-03-09", finish: "2027-03-09" },
      G2: { start: f.schedule.byId.G2.start, finish: f.schedule.byId.G2.finish },
    };
    const c = detectConflicts({
      next: f.schedule,
      activities: acts,
      feasibility: f.feasibility,
      calendar: cal,
      previous,
    });
    const slipped = c.filter((x) => x.kind === "slipped_milestone");
    expect(slipped.map((x) => x.activityIds[0])).toEqual(["G"]);
    expect(slipped[0].message).toMatch(/slipped 2 working days/);
  });

  it("a milestone that moved EARLIER is not a conflict", () => {
    const f = fit("2027-06-01");
    const previous = { G: { start: "2027-04-20", finish: "2027-04-20" } };
    expect(
      detectConflicts({
        next: f.schedule,
        activities: acts,
        feasibility: f.feasibility,
        calendar: cal,
        previous,
      })
    ).toEqual([]);
  });

  it("warns when the requested start is not a working day", () => {
    const f = fitToWindow({
      activities: acts,
      calendar: cal,
      startDay: "2027-03-12",
      finishDay: "2027-06-01",
      bufferPct: 0,
      basis: "MOST_LIKELY",
    });
    const c = detectConflicts({
      next: f.schedule,
      activities: acts,
      feasibility: f.feasibility,
      calendar: cal,
    });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ kind: "start_moved", severity: "warning" });
    expect(c[0].message).toContain("2027-03-14");
  });
});
