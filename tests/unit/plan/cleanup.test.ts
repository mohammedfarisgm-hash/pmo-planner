import { describe, expect, it } from "vitest";
import { cleanUpStandardItems } from "@/lib/plan/cleanup";
import { demoPlan } from "@/lib/plan/demo";
import { findCycle } from "@/lib/plan/graph";
import { hasErrors, validatePlan } from "@/lib/plan/ops";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { STANDARD_ITEMS, STANDARD_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { matchesStandardItem } from "@/lib/plan/standard-match";
import { templatePlan } from "@/lib/plan/templates";
import type { Plan, PlanActivity } from "@/lib/plan/types";

const act = (over: Partial<PlanActivity> & { id: string; name: string }): PlanActivity => {
  const zero = over.isMilestone || over.isGate;
  return {
    workstreamId: "gov",
    parentId: null,
    wbsCode: "",
    description: "",
    deliverable: "",
    processGroup: "PLANNING",
    durationO: zero ? 0 : 1,
    durationM: zero ? 0 : 2,
    durationP: zero ? 0 : 3,
    effortHours: null,
    ownerRole: "",
    isMilestone: false,
    isGate: false,
    standardKey: null,
    dependencies: [],
    ...over,
  };
};
const dep = (id: string) => ({ predecessorId: id, type: "FS" as const, lagDays: 0 });

/**
 * The plan of the real demo project, as built before the matcher knew the wording: the model's own governance workstream
 * with its standard items, a gate it called "Formal Closure/Sign-off" that nothing adopted, and the separate "Project
 * Management" workstream holding the copies the old enforcement added.
 */
function oldDemoPlan(): Plan {
  return {
    workstreams: [
      { id: "pm", name: "Project Management", description: "" },
      { id: "gov", name: "Project Governance & Management", description: "" },
      { id: "ven", name: "Venue & Logistics", description: "" },
    ],
    activities: [
      act({
        id: "fc",
        name: "Formal Closure & Handover",
        workstreamId: "pm",
        standardKey: "FORMAL_CLOSURE",
        processGroup: "CLOSING",
        dependencies: [dep("gl"), dep("ll")],
      }),
      act({
        id: "cg",
        name: "Closure Sign-off",
        workstreamId: "pm",
        standardKey: "GATE_CLOSURE",
        isGate: true,
        isMilestone: true,
        durationM: 0,
        processGroup: "CLOSING",
        dependencies: [dep("gl"), dep("ll"), dep("fc")],
      }),
      act({ id: "charter", name: "Project Charter", standardKey: "PROJECT_CHARTER" }),
      act({
        id: "gc",
        name: "Charter Sign-off",
        standardKey: "GATE_CHARTER",
        isGate: true,
        isMilestone: true,
        durationM: 0,
        dependencies: [dep("charter")],
      }),
      act({
        id: "ll",
        name: "Lessons Learned",
        standardKey: "LESSONS_LEARNED",
        processGroup: "CLOSING",
        dependencies: [dep("gl")],
      }),
      // The model's own closing gate: not adopted, so it sits next to the two added copies.
      act({
        id: "dup",
        name: "Formal Closure/Sign-off",
        isGate: true,
        isMilestone: true,
        durationM: 0,
        processGroup: "CLOSING",
        dependencies: [dep("ll"), dep("v1")],
      }),
      act({ id: "v1", name: "Define venue requirements", workstreamId: "ven" }),
      act({
        id: "gl",
        name: "Go-Live Approval",
        standardKey: "GATE_GOLIVE",
        isGate: true,
        isMilestone: true,
        durationM: 0,
        workstreamId: "ven",
        dependencies: [dep("v1")],
      }),
      // Something that waited for the copy.
      act({
        id: "post",
        name: "Send thank-you notes",
        workstreamId: "ven",
        dependencies: [dep("dup")],
      }),
    ],
  };
}

describe("clean up standard items", () => {
  const out = cleanUpStandardItems(oldDemoPlan());

  it("merges the duplicate closing gate into the one that carries the key", () => {
    expect(out.changed).toBe(true);
    expect(out.merged).toHaveLength(1);
    expect(out.merged[0]).toContain('"Formal Closure/Sign-off"');
    expect(out.plan.activities.some((a) => a.id === "dup")).toBe(false);
    expect(out.plan.activities.find((a) => a.id === "cg")!.standardKey).toBe("GATE_CLOSURE");
  });

  it("what waited for the copy waits for the kept one, and what the copy waited for is kept", () => {
    const post = out.plan.activities.find((a) => a.id === "post")!;
    expect(post.dependencies.map((d) => d.predecessorId)).toEqual(["cg"]);
    const kept = out.plan.activities.find((a) => a.id === "cg")!;
    // The kept gate already waited for Go-Live, Lessons Learned and the closure; it now also waits for the venue work the copy waited for.
    expect(kept.dependencies.map((d) => d.predecessorId).sort()).toEqual(["fc", "gl", "ll", "v1"]);
    expect(findCycle(out.plan.activities)).toBeNull();
  });

  it("moves the standard items out of the separate 'Project Management' workstream and removes it", () => {
    expect(out.removedWorkstreams).toEqual(["Project Management"]);
    expect(out.plan.workstreams.map((w) => w.name)).not.toContain("Project Management");
    expect(out.moved.sort()).toEqual(["Closure Sign-off", "Formal Closure & Handover"]);
    const gov = out.plan.workstreams.find((w) => w.name === "Project Governance & Management")!;
    expect(out.plan.activities.find((a) => a.id === "fc")!.workstreamId).toBe(gov.id);
    // Every activity is in a workstream that still exists.
    const ws = new Set(out.plan.workstreams.map((w) => w.id));
    for (const a of out.plan.activities) expect(ws.has(a.workstreamId), a.name).toBe(true);
  });

  it("each standard item and gate is in the plan once, by key and by the matcher new plans use", () => {
    const full = cleanUpStandardItems(ensureStandardItems(oldDemoPlan())).plan;
    for (const key of STANDARD_KEYS)
      expect(
        full.activities.filter((a) => a.standardKey === key),
        key
      ).toHaveLength(1);
    for (const item of STANDARD_ITEMS)
      expect(
        full.activities.filter((a) => matchesStandardItem(item.key, !!item.isGate, a)),
        item.name
      ).toHaveLength(1);
  });

  it("is idempotent, and renumbers the codes", () => {
    expect(cleanUpStandardItems(out.plan).changed).toBe(false);
    expect(out.plan.activities.every((a) => a.wbsCode !== "")).toBe(true);
  });

  it("a plan that was never wrong is left as it is, for every template", () => {
    for (const type of PROJECT_TYPES) {
      const p = ensureStandardItems(templatePlan(type));
      const r = cleanUpStandardItems(p);
      expect(r.changed, type).toBe(false);
      expect(r.plan, type).toBe(p);
    }
  });

  it("the cleaned plan is valid", () => {
    const errs = validatePlan(ensureStandardItems(out.plan), STANDARD_KEYS).filter(
      (i) => i.severity === "error"
    );
    expect(errs.map((i) => i.message)).toEqual([]);
  });

  it("two unmarked copies are merged into the first, which takes the key", () => {
    const p: Plan = {
      workstreams: [{ id: "gov", name: "Governance", description: "" }],
      activities: [
        act({ id: "a", name: "Risk Register" }),
        act({ id: "b", name: "Compile Risk Register" }),
        act({ id: "c", name: "Review", dependencies: [dep("b")] }),
      ],
    };
    const r = cleanUpStandardItems(p);
    expect(r.plan.activities.map((a) => a.id)).toEqual(["a", "c"]);
    expect(r.plan.activities.find((a) => a.id === "a")!.standardKey).toBe("RISK_REGISTER");
    expect(
      r.plan.activities.find((a) => a.id === "c")!.dependencies.map((d) => d.predecessorId)
    ).toEqual(["a"]);
  });

  it("a merge that would add a loop leaves the loop out", () => {
    const p: Plan = {
      workstreams: [{ id: "gov", name: "Governance", description: "" }],
      activities: [
        act({ id: "a", name: "Risk Register", standardKey: "RISK_REGISTER" }),
        act({ id: "x", name: "Review the register", dependencies: [dep("a")] }),
        // The copy waited for the review, which waits for the kept one: copying that link would be a loop.
        act({ id: "b", name: "Compile Risk Register", dependencies: [dep("x")] }),
      ],
    };
    const r = cleanUpStandardItems(p);
    expect(r.plan.activities.some((a) => a.id === "b")).toBe(false);
    expect(findCycle(r.plan.activities)).toBeNull();
  });

  it("templates keep their own 'Project Management' workstream when no other workstream holds the standard items", () => {
    const p = ensureStandardItems(templatePlan("EVENT_CONFERENCE"));
    expect(p.workstreams.some((w) => w.name === "Project Management")).toBe(true);
    expect(
      cleanUpStandardItems(p).plan.workstreams.some((w) => w.name === "Project Management")
    ).toBe(true);
  });
});

describe("the seeded demo plan", () => {
  const plan = demoPlan();

  it("has every standard item and gate exactly once, and needs no clean-up", () => {
    for (const key of STANDARD_KEYS)
      expect(
        plan.activities.filter((a) => a.standardKey === key),
        key
      ).toHaveLength(1);
    expect(cleanUpStandardItems(plan).changed).toBe(false);
    expect(hasErrors(validatePlan(plan, STANDARD_KEYS))).toBe(false);
  });

  it("has no second copy of the closing items and no separate management workstream beside the standard items", () => {
    expect(plan.activities.filter((a) => /closure/i.test(a.name) && a.isGate)).toHaveLength(1);
    expect(plan.activities.filter((a) => /closure/i.test(a.name) && !a.isGate)).toHaveLength(1);
    expect(plan.workstreams.filter((w) => /management/i.test(w.name)).length).toBeLessThanOrEqual(
      1
    );
  });
});
