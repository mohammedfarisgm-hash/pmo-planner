import { describe, expect, it } from "vitest";
import { checkBaselineReadiness, type ReadinessInput } from "@/lib/baseline/readiness";

const clean = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
  planIssues: [],
  raciViolations: [],
  gates: [],
  schedule: {
    ready: true,
    notReadyReason: null,
    conflicts: [],
    fits: true,
    shortfallDays: 0,
    projectedFinish: "2027-06-30",
    requestedFinish: "2027-06-30",
  },
  ...over,
});
const full = { risks: 3, communicationItems: 4, budget: 1000, deliverables: "A conference" };

describe("an event project must say what it is ready for", () => {
  const kinds = (i: ReadinessInput) => checkBaselineReadiness(i).blockers.map((b) => b.kind);

  it("no event dates and no 'No fixed date' is a blocker, fixed in the timeline step", () => {
    const r = checkBaselineReadiness(
      clean({ timeline: { eventDatesRequired: true, hasEventDates: false, noFixedDate: false } })
    );
    expect(r.blockers.map((b) => b.kind)).toEqual(["NO_EVENT_DATES"]);
    expect(r.blockers[0].fixIn).toBe("timeline");
    expect(r.canApprove).toBe(false);
  });

  it("event dates clear it, and so does an explicit 'No fixed date'", () => {
    expect(
      kinds(
        clean({ timeline: { eventDatesRequired: true, hasEventDates: true, noFixedDate: false } })
      )
    ).toEqual([]);
    expect(
      kinds(
        clean({ timeline: { eventDatesRequired: true, hasEventDates: false, noFixedDate: true } })
      )
    ).toEqual([]);
  });

  it("a project that is not an event is never asked", () => {
    expect(
      kinds(
        clean({ timeline: { eventDatesRequired: false, hasEventDates: false, noFixedDate: false } })
      )
    ).toEqual([]);
  });

  it("when nothing is said about the timeline nothing is checked (re-baselines and change requests)", () => {
    expect(kinds(clean())).toEqual([]);
  });

  it("it is a blocker, not something a reason can acknowledge", () => {
    const r = checkBaselineReadiness(
      clean({
        timeline: { eventDatesRequired: true, hasEventDates: false, noFixedDate: false },
        schedule: {
          ready: true,
          notReadyReason: null,
          conflicts: [],
          fits: false,
          shortfallDays: 3,
          projectedFinish: "2027-07-05",
          requestedFinish: "2027-06-30",
        },
      })
    );
    expect(r.blockers.map((b) => b.kind)).toContain("NO_EVENT_DATES");
    expect(r.needsAcknowledgement).toBe(false);
    expect(r.canApprove).toBe(false);
  });
});

describe("warnings never block", () => {
  it("an empty risk register, an empty communication plan, no budget and no deliverables", () => {
    const r = checkBaselineReadiness(
      clean({ content: { risks: 0, communicationItems: 0, budget: null, deliverables: "  " } })
    );
    expect(r.warnings.map((w) => w.kind).sort()).toEqual(
      ["NO_BUDGET", "NO_COMMS", "NO_DELIVERABLES", "NO_RISKS"].sort()
    );
    expect(r.blockers).toEqual([]);
    expect(r.canApprove).toBe(true);
    expect(r.needsAcknowledgement).toBe(false);
  });

  it("each one appears only for its own gap", () => {
    const one = (over: Partial<NonNullable<ReadinessInput["content"]>>) =>
      checkBaselineReadiness(clean({ content: { ...full, ...over } })).warnings.map((w) => w.kind);
    expect(one({})).toEqual([]);
    expect(one({ risks: 0 })).toEqual(["NO_RISKS"]);
    expect(one({ communicationItems: 0 })).toEqual(["NO_COMMS"]);
    expect(one({ budget: 0 })).toEqual(["NO_BUDGET"]);
    expect(one({ budget: null })).toEqual(["NO_BUDGET"]);
    expect(one({ deliverables: "" })).toEqual(["NO_DELIVERABLES"]);
  });

  it("each says where to look", () => {
    const r = checkBaselineReadiness(
      clean({ content: { risks: 0, communicationItems: 0, budget: null, deliverables: "" } })
    );
    const where = Object.fromEntries(r.warnings.map((w) => [w.kind, w.fixIn]));
    expect(where).toEqual({
      NO_RISKS: "risks",
      NO_COMMS: "comms",
      NO_BUDGET: "intake",
      NO_DELIVERABLES: "intake",
    });
  });

  it("with real blockers the warnings are still listed, and the blockers still block", () => {
    const r = checkBaselineReadiness(
      clean({
        gates: [{ id: "g", code: "1", name: "Gate", approverStakeholderId: null }],
        content: { ...full, risks: 0 },
      })
    );
    expect(r.blockers.map((b) => b.kind)).toEqual(["GATE_APPROVER"]);
    expect(r.warnings.map((w) => w.kind)).toEqual(["NO_RISKS"]);
    expect(r.canApprove).toBe(false);
  });

  it("nothing is said when nothing was given to check", () => {
    expect(checkBaselineReadiness(clean()).warnings).toEqual([]);
  });
});
