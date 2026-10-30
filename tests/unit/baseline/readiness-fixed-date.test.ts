import { describe, expect, it } from "vitest";
import { checkBaselineReadiness, type ReadinessInput } from "@/lib/baseline/readiness";
import { ragStatus } from "@/lib/progress/metrics";
import {
  preparationCountText,
  readyInTimeText,
  contingencyShortText,
  eventAtRiskText,
  feasibilityState,
} from "@/lib/progress/feasibility-text";

const fixed = (over: Partial<NonNullable<ReadinessInput["schedule"]["fixedDate"]>>) => ({
  bareFits: true,
  preparationLateDays: 0,
  contingencyDays: 7,
  contingencyShortDays: 3,
  spareDays: 4,
  ...over,
});
const input = (schedule: Partial<ReadinessInput["schedule"]>): ReadinessInput => ({
  planIssues: [],
  raciViolations: [],
  gates: [],
  schedule: {
    ready: true,
    notReadyReason: null,
    conflicts: [],
    fits: false,
    shortfallDays: 3,
    projectedFinish: "2027-02-12",
    requestedFinish: "2027-02-08",
    ...schedule,
  },
});

describe("fixed-date feasibility wording", () => {
  it("the two sentences are exactly the ones the product shows", () => {
    expect(eventAtRiskText(3)).toBe(
      "Event at risk: preparation finishes 3 working days after Event Day 1."
    );
    expect(eventAtRiskText(1)).toBe(
      "Event at risk: preparation finishes 1 working day after Event Day 1."
    );
    expect(contingencyShortText({ spareDays: 4, neededDays: 7, shortDays: 3 })).toBe(
      "Ready in time with 4 working days to spare, but the contingency needs 7. Short by 3."
    );
  });

  it("late preparation is red, contingency only is amber, otherwise ok", () => {
    expect(feasibilityState({ fits: false, bareFits: false })).toBe("late");
    expect(feasibilityState({ fits: false, bareFits: true })).toBe("contingency");
    expect(feasibilityState({ fits: true, bareFits: true })).toBe("ok");
  });
});

describe("baseline readiness for a fixed date", () => {
  it("contingency that does not fully fit is a warning: no acknowledgement, the plan can be baselined", () => {
    const r = checkBaselineReadiness(input({ fixedDate: fixed({}) }));
    expect(r.missedFinish).toBeNull();
    expect(r.canApprove).toBe(true);
    expect(r.needsAcknowledgement).toBe(false);
    expect(r.warnings.map((w) => w.kind)).toContain("CONTINGENCY_SHORT");
    expect(r.warnings.find((w) => w.kind === "CONTINGENCY_SHORT")!.message).toBe(
      "Ready in time with 4 working days to spare, but the contingency needs 7. Short by 3."
    );
  });

  it("a late preparation still needs a written reason, in the event-at-risk words", () => {
    const r = checkBaselineReadiness(
      input({ fixedDate: fixed({ bareFits: false, preparationLateDays: 2, spareDays: 0 }) })
    );
    expect(r.missedFinish?.message).toBe(eventAtRiskText(2));
    expect(r.needsAcknowledgement).toBe(true);
    expect(r.canApprove).toBe(false);
    expect(r.warnings.map((w) => w.kind)).not.toContain("CONTINGENCY_SHORT");
  });

  it("without a fixed date the old rule holds: missing the finish needs a reason", () => {
    const r = checkBaselineReadiness(input({ fixedDate: null }));
    expect(r.missedFinish?.kind).toBe("MISSED_FINISH");
    expect(r.warnings.map((w) => w.kind)).not.toContain("CONTINGENCY_SHORT");
  });
});

describe("schedule health for a fixed date", () => {
  const base = {
    spi: null,
    forecastFinish: "2027-02-12",
    baselineFinish: "2027-02-12",
    requestedFinish: null,
    amberPct: 90,
    redPct: 75,
  };
  it("contingency short alone is AMBER with the wording", () => {
    const r = ragStatus({
      ...base,
      contingencyShort: { spareDays: 4, neededDays: 7, shortDays: 3 },
    });
    expect(r.rag).toBe("AMBER");
    expect(r.reasons).toEqual([
      "Ready in time with 4 working days to spare, but the contingency needs 7. Short by 3.",
    ]);
  });
  it("a late preparation is RED, and with no finish target nothing is compared to one", () => {
    expect(ragStatus({ ...base, eventAtRiskDays: 2 }).rag).toBe("RED");
    expect(
      ragStatus({ ...base, forecastFinish: "2030-01-01", baselineFinish: "2030-01-01" }).rag
    ).toBe("GREEN");
  });
});

describe("the GREEN wording", () => {
  const p = { neededDays: 56, neededWithContingencyDays: 63, availableDays: 69 };
  it("shows both spare figures, before and after the contingency", () => {
    expect(readyInTimeText(p)).toBe("Ready in time: 13 working days spare, 6 after contingency.");
    expect(readyInTimeText({ ...p, availableDays: 57 })).toBeNull(); // contingency short: amber has its own words
    expect(readyInTimeText({ ...p, availableDays: 50 })).toBeNull(); // late: red
    expect(readyInTimeText({ ...p, availableDays: 57, neededWithContingencyDays: 57 })).toBe(
      "Ready in time: 1 working day spare, 0 after contingency."
    );
  });
  it("is part of the one preparation sentence every screen and export shows", () => {
    expect(preparationCountText(p)).toContain(
      "Ready in time: 13 working days spare, 6 after contingency."
    );
    expect(preparationCountText({ ...p, availableDays: 50 })).not.toContain("Ready in time");
  });
});
