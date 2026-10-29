import { describe, expect, it } from "vitest";
import { checkBaselineReadiness, reasonError, type ReadinessInput } from "@/lib/baseline/readiness";
import {
  compareBaselines,
  nextVersion,
  snapshotSchema,
  type BaselineSnapshot,
} from "@/lib/baseline/snapshot";

const ready: ReadinessInput = {
  planIssues: [],
  raciViolations: [],
  gates: [{ id: "g1", code: "1.4", name: "Charter Sign-off", approverStakeholderId: "s1" }],
  schedule: {
    ready: true,
    notReadyReason: null,
    conflicts: [],
    fits: true,
    shortfallDays: 0,
    projectedFinish: "2027-06-01",
    requestedFinish: "2027-06-30",
  },
};
const withSchedule = (s: Partial<ReadinessInput["schedule"]>): ReadinessInput => ({
  ...ready,
  schedule: { ...ready.schedule, ...s },
});

describe("checkBaselineReadiness", () => {
  it("allows a clean plan", () => {
    const r = checkBaselineReadiness(ready);
    expect(r).toMatchObject({ canApprove: true, needsAcknowledgement: false, blockers: [] });
  });

  it("blocks on RACI violations and lists each one", () => {
    const r = checkBaselineReadiness({
      ...ready,
      raciViolations: [
        {
          activityId: "a1",
          kind: "NO_ACCOUNTABLE",
          message: "1.1 Book venue: needs one Accountable person.",
        },
        {
          activityId: "a2",
          kind: "NO_RESPONSIBLE",
          message: "1.2 Hire AV: needs at least one Responsible person.",
        },
      ],
    });
    expect(r.canApprove).toBe(false);
    expect(r.blockers.map((b) => b.kind)).toEqual(["RACI", "RACI"]);
    expect(r.blockers[0].message).toContain("Book venue");
    expect(r.blockers[0].fixIn).toBe("raci");
  });

  it("blocks on a gate without an approver, naming the gate", () => {
    const r = checkBaselineReadiness({
      ...ready,
      gates: [{ id: "g2", code: "3.9", name: "Go-Live Approval", approverStakeholderId: null }],
    });
    expect(r.blockers).toHaveLength(1);
    expect(r.blockers[0]).toMatchObject({
      kind: "GATE_APPROVER",
      fixIn: "gates",
      activityIds: ["g2"],
    });
    expect(r.blockers[0].message).toContain("Go-Live Approval");
  });

  it("blocks on plan errors but not plan warnings", () => {
    const warn = checkBaselineReadiness({
      ...ready,
      planIssues: [{ severity: "warning", code: "W", message: "Looks short." }],
    });
    expect(warn.canApprove).toBe(true);
    const err = checkBaselineReadiness({
      ...ready,
      planIssues: [{ severity: "error", code: "CYCLE", message: "Circular dependency." }],
    });
    expect(err.blockers[0].kind).toBe("PLAN_INVALID");
  });

  it("blocks when there is no schedule", () => {
    const r = checkBaselineReadiness(
      withSchedule({ ready: false, notReadyReason: "Set the start and finish dates.", fits: null })
    );
    expect(r.blockers).toEqual([
      expect.objectContaining({ kind: "NO_SCHEDULE", message: "Set the start and finish dates." }),
    ]);
  });

  it("a missed finish can be acknowledged, and says by how much", () => {
    const r = checkBaselineReadiness(
      withSchedule({
        fits: false,
        shortfallDays: 3,
        projectedFinish: "2027-07-05",
        conflicts: [
          { kind: "finish_at_risk", severity: "error", message: "x", activityIds: [] },
          { kind: "negative_float", severity: "error", message: "y", activityIds: ["a1"] },
        ],
      })
    );
    expect(r.blockers).toEqual([]);
    expect(r.canApprove).toBe(false);
    expect(r.needsAcknowledgement).toBe(true);
    expect(r.missedFinish?.message).toContain("3 working days after the requested finish");
  });

  it("any OTHER scheduling conflict cannot be acknowledged", () => {
    const r = checkBaselineReadiness(
      withSchedule({
        fits: false,
        shortfallDays: 1,
        conflicts: [
          {
            kind: "dependency_blocked",
            severity: "error",
            message: "B cannot start then.",
            activityIds: ["b"],
          },
        ],
      })
    );
    expect(r.blockers.map((b) => b.kind)).toEqual(["SCHEDULE_CONFLICT"]);
    expect(r.needsAcknowledgement).toBe(false); // blockers come first
    expect(r.missedFinish).not.toBeNull();
  });

  it("negative float on a plan that otherwise fits is a hard conflict", () => {
    const r = checkBaselineReadiness(
      withSchedule({
        fits: true,
        conflicts: [
          { kind: "negative_float", severity: "error", message: "n", activityIds: ["a"] },
        ],
      })
    );
    expect(r.blockers.map((b) => b.kind)).toEqual(["SCHEDULE_CONFLICT"]);
  });

  it("warnings never block", () => {
    const r = checkBaselineReadiness(
      withSchedule({
        conflicts: [{ kind: "start_moved", severity: "warning", message: "w", activityIds: [] }],
      })
    );
    expect(r.canApprove).toBe(true);
  });

  it("reports everything at once", () => {
    const r = checkBaselineReadiness({
      planIssues: [],
      raciViolations: [{ activityId: "a", kind: "NO_ACCOUNTABLE", message: "m" }],
      gates: [{ id: "g", code: "1", name: "G", approverStakeholderId: null }],
      schedule: { ...ready.schedule, fits: false, shortfallDays: 2 },
    });
    expect(r.blockers.map((b) => b.kind)).toEqual(["RACI", "GATE_APPROVER"]);
    expect(r.missedFinish).not.toBeNull();
  });
});

describe("reasonError", () => {
  it("wants real text of sensible length", () => {
    expect(reasonError("")).not.toBeNull();
    expect(reasonError("   short ")).not.toBeNull();
    expect(reasonError(undefined)).not.toBeNull();
    expect(reasonError("x".repeat(2001))).not.toBeNull();
    expect(reasonError("The venue moved the date.")).toBeNull();
  });
});

const snap = (acts: { id: string; start: string; finish: string }[]): BaselineSnapshot =>
  snapshotSchema.parse({
    format: 1,
    window: {
      start: "2027-03-07",
      requestedFinish: "2027-06-30",
      projectedFinish: "2027-06-01",
      workingDays: 60,
    },
    buffer: { pct: 10, bufferBefore: {}, tailBuffer: 0 },
    calendar: { weekendDays: [5, 6], holidays: [] },
    acknowledgement: null,
    activities: acts.map((x) => ({
      ...x,
      wbsCode: x.id,
      name: `Activity ${x.id}`,
      parentId: null,
      workstreamId: null,
      isMilestone: false,
      isGate: false,
      isCritical: false,
      duration: 3,
      ownerRole: "",
      assigneeId: null,
      approverStakeholderId: null,
      startNoEarlierThan: null,
      dependencies: [],
    })),
    workstreams: [],
    stakeholders: [],
    raci: [],
    risks: [],
    meetings: [],
  });

describe("snapshots", () => {
  it("version numbers only go up", () => {
    expect(nextVersion([])).toBe(1);
    expect(nextVersion([{ version: 1 }, { version: 3 }, { version: 2 }])).toBe(4);
  });

  it("rejects a malformed snapshot", () => {
    expect(() => snapshotSchema.parse({ format: 2 })).toThrow();
  });

  it("compares two baselines: moved, added and removed", () => {
    const a = snap([
      { id: "x", start: "2027-03-07", finish: "2027-03-09" },
      { id: "y", start: "2027-03-10", finish: "2027-03-11" },
      { id: "gone", start: "2027-03-10", finish: "2027-03-11" },
    ]);
    const b = snap([
      { id: "x", start: "2027-03-07", finish: "2027-03-09" },
      { id: "y", start: "2027-03-14", finish: "2027-03-15" },
      { id: "new", start: "2027-03-14", finish: "2027-03-15" },
    ]);
    const d = compareBaselines(a, b);
    expect(d.map((x) => x.id).sort()).toEqual(["gone", "new", "y"]);
    expect(d.find((x) => x.id === "y")?.finishShiftCalendarDays).toBe(4);
    expect(d.find((x) => x.id === "gone")?.after).toBeNull();
    expect(d.find((x) => x.id === "new")?.before).toBeNull();
  });
});
