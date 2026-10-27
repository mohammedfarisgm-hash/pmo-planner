import { describe, expect, it } from "vitest";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { templatePlan } from "@/lib/plan/templates";
import { findCycle } from "@/lib/plan/graph";
import { hasErrors, planStats, validatePlan } from "@/lib/plan/ops";
import { missingStandardKeys, STANDARD_KEYS } from "@/lib/plan/standard";
import { planSchema } from "@/lib/plan/types";

describe.each(PROJECT_TYPES)("built-in template: %s", (type) => {
  const plan = templatePlan(type);

  it("is structurally valid (no errors) and acyclic", () => {
    const errors = validatePlan(plan, STANDARD_KEYS).filter((i) => i.severity === "error");
    expect(errors).toEqual([]);
    expect(findCycle(plan.activities)).toBeNull();
  });

  it("contains every PMBOK standard artifact and all four gates", () => {
    expect(missingStandardKeys(plan)).toEqual([]);
    const gates = plan.activities.filter((a) => a.isGate).map((a) => a.name);
    expect(gates).toEqual(
      expect.arrayContaining([
        "Charter Sign-off",
        "Plan Approval",
        "Go-Live Approval",
        "Closure Sign-off",
      ])
    );
  });

  it("covers all five PMBOK process groups", () => {
    const groups = new Set(plan.activities.map((a) => a.processGroup));
    for (const g of ["INITIATING", "PLANNING", "EXECUTING", "MONITORING_CONTROLLING", "CLOSING"])
      expect(groups.has(g as never)).toBe(true);
  });

  it("has several workstreams, realistic task counts and sensible PERT ranges", () => {
    const s = planStats(plan);
    expect(plan.workstreams.length).toBeGreaterThanOrEqual(5);
    expect(s.leafTasks).toBeGreaterThanOrEqual(25);
    expect(s.leafTasks).toBeLessThanOrEqual(80);
    for (const a of plan.activities.filter((x) => !x.isMilestone)) {
      expect(a.durationO).toBeLessThanOrEqual(a.durationM);
      expect(a.durationM).toBeLessThanOrEqual(a.durationP);
    }
  });

  it("gives every task an owner role and a deliverable", () => {
    for (const a of plan.activities.filter((x) => !x.isMilestone)) {
      expect(a.ownerRole.trim().length).toBeGreaterThan(0);
      expect(a.deliverable.trim().length).toBeGreaterThan(0);
    }
  });

  it("assigns unique WBS codes derived from the tree", () => {
    const codes = plan.activities.map((a) => a.wbsCode);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((c) => /^\d+(\.\d+)+$/.test(c))).toBe(true);
  });

  it("round-trips through the editor payload schema", () => {
    expect(planSchema.safeParse(plan).success).toBe(true);
  });

  it("returns fresh ids on every call (no shared mutable state)", () => {
    const again = templatePlan(type);
    expect(again.activities[0].id).not.toBe(plan.activities[0].id);
  });
});

describe("template selection", () => {
  it("unknown types fall back to the generic template", () => {
    const p = templatePlan("SOMETHING_ELSE");
    expect(missingStandardKeys(p)).toEqual([]);
    expect(hasErrors(validatePlan(p))).toBe(false);
  });
  it("templates are specific to their type, not one generic list", () => {
    const names = (t: string) => new Set(templatePlan(t).activities.map((a) => a.name));
    expect(names("EVENT_CONFERENCE").has("Site visits and venue selection")).toBe(true);
    expect(names("IT_IMPLEMENTATION").has("Plan and execute data migration")).toBe(true);
    expect(names("EVENT_CONFERENCE").has("Plan and execute data migration")).toBe(false);
    expect(names("CONSTRUCTION_FITOUT").has("Authority permits and approvals")).toBe(true);
  });
  it("covers all 13 project types from the brief", () => {
    expect(PROJECT_TYPES).toHaveLength(13);
  });
});
