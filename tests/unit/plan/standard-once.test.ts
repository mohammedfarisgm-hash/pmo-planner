import { describe, expect, it } from "vitest";
import { STANDARD_ITEMS, STANDARD_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { matchesStandardItem } from "@/lib/plan/standard-match";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { renumber } from "@/lib/plan/ops";
import { templatePlan } from "@/lib/plan/templates";
import type { Plan, PlanActivity } from "@/lib/plan/types";

/** Every standard item and gate is in the plan exactly once, by key AND by name. */
function expectEachExactlyOnce(plan: Plan, label: string) {
  for (const key of STANDARD_KEYS)
    expect(plan.activities.filter((a) => a.standardKey === key).length, `${label}: ${key}`).toBe(1);
  // By name too: an item the model worded its own way still counts, and nothing else reads as the same item.
  for (const item of STANDARD_ITEMS) {
    const same = plan.activities.filter((x) => matchesStandardItem(item.key, !!item.isGate, x));
    expect(same.length, `${label}: "${item.name}" appears by name`).toBe(1);
  }
  // Nothing else in the plan is the closure: one closure artifact, one closure gate.
  const closing = plan.activities.filter((x) => /closure/i.test(x.name));
  expect(
    closing.filter((x) => x.isGate),
    label + ": closure gates"
  ).toHaveLength(1);
  expect(
    closing.filter((x) => !x.isGate),
    label + ": closure artifacts"
  ).toHaveLength(1);
}

const act = (over: Partial<PlanActivity> & { id: string; name: string }): PlanActivity => ({
  workstreamId: "ws-gov",
  parentId: null,
  wbsCode: "",
  description: "",
  deliverable: "",
  processGroup: "PLANNING",
  durationO: 1,
  durationM: 2,
  durationP: 3,
  effortHours: null,
  ownerRole: "",
  isMilestone: false,
  isGate: false,
  standardKey: null,
  dependencies: [],
  ...over,
});

/** The shape of a real plan: the model's own governance workstream, and its own name for the closing item. */
function modelPlan(closing: PlanActivity[]): Plan {
  return {
    workstreams: [
      { id: "ws-gov", name: "Project Governance & Management", description: "" },
      { id: "ws-venue", name: "Venue & Logistics", description: "" },
    ],
    activities: [
      act({ id: "a1", name: "Project Charter" }),
      act({ id: "a2", name: "Charter Sign-off", isGate: true, isMilestone: true, durationM: 0 }),
      act({ id: "a3", name: "Stakeholder Register" }),
      act({ id: "a4", name: "Communication Plan" }),
      act({ id: "a5", name: "Plan Approval", isGate: true, isMilestone: true, durationM: 0 }),
      act({ id: "a6", name: "Change Control" }),
      act({ id: "a7", name: "Status Reporting" }),
      act({ id: "a8", name: "Lessons Learned" }),
      ...closing,
      act({ id: "v1", name: "Define venue requirements", workstreamId: "ws-venue" }),
      act({
        id: "g1",
        name: "Go-Live Approval",
        isGate: true,
        isMilestone: true,
        durationM: 0,
        workstreamId: "ws-venue",
      }),
    ],
  };
}

describe("every plan has each standard item and gate exactly once", () => {
  it("all built-in templates", () => {
    for (const type of PROJECT_TYPES)
      expectEachExactlyOnce(ensureStandardItems(templatePlan(type)), type);
  });

  it("with execution days added", () => {
    for (const type of PROJECT_TYPES)
      expectEachExactlyOnce(
        syncExecutionActivities(ensureStandardItems(templatePlan(type)), 3).plan,
        `${type} + execution days`
      );
  });

  it("is stable: running the enforcement twice never adds a second copy", () => {
    for (const type of PROJECT_TYPES) {
      const once = ensureStandardItems(templatePlan(type));
      expectEachExactlyOnce(ensureStandardItems(once), `${type} twice`);
    }
  });

  it("the real case: a model flags 'Formal Closure/Sign-off' as a GATE (the closure gate, not a third closing item)", () => {
    const plan = ensureStandardItems(
      modelPlan([
        act({
          id: "c1",
          name: "Formal Closure/Sign-off",
          isGate: true,
          isMilestone: true,
          durationM: 0,
          processGroup: "CLOSING",
        }),
      ])
    );
    expectEachExactlyOnce(plan, "gate-flagged closure");
    // The model's own item became the closure gate.
    expect(plan.activities.find((a) => a.id === "c1")!.standardKey).toBe("GATE_CLOSURE");
  });

  it("the model flags it as an artifact (the usual case): it is the closure artifact, and the gate is added once", () => {
    const plan = ensureStandardItems(
      modelPlan([act({ id: "c1", name: "Formal Closure/Sign-off", processGroup: "CLOSING" })])
    );
    expectEachExactlyOnce(plan, "artifact-flagged closure");
    expect(plan.activities.find((a) => a.id === "c1")!.standardKey).toBe("FORMAL_CLOSURE");
  });

  it("the model writes both the artifact and the gate under its own names", () => {
    const plan = ensureStandardItems(
      modelPlan([
        act({ id: "c1", name: "Formal Closure and Handover", processGroup: "CLOSING" }),
        act({
          id: "c2",
          name: "Project Closure Sign-off",
          isGate: true,
          isMilestone: true,
          durationM: 0,
          processGroup: "CLOSING",
        }),
      ])
    );
    expectEachExactlyOnce(plan, "both named");
  });

  it("what is still missing goes next to the model's own standard items, not into a second management workstream", () => {
    const plan = ensureStandardItems(
      modelPlan([act({ id: "c1", name: "Formal Closure/Sign-off", processGroup: "CLOSING" })])
    );
    expect(plan.workstreams.map((w) => w.name)).not.toContain("Project Management");
    const gov = plan.workstreams.find((w) => w.name === "Project Governance & Management")!;
    // Standard items that were missing (the Scope Statement, the closure gate, ...) joined the governance workstream.
    const added = plan.activities.filter(
      (a) =>
        a.standardKey && !a.id.startsWith("a") && !a.id.startsWith("c") && !a.id.startsWith("g")
    );
    expect(added.length).toBeGreaterThan(0);
    for (const a of added) expect(a.workstreamId, a.name).toBe(gov.id);
  });

  it("a plan with no standard items at all still gets one management workstream", () => {
    const empty: Plan = {
      workstreams: [{ id: "w", name: "Delivery", description: "" }],
      activities: [act({ id: "x", name: "Do the work", workstreamId: "w" })],
    };
    const plan = renumber(ensureStandardItems(empty));
    expect(plan.workstreams.filter((w) => w.name === "Project Management")).toHaveLength(1);
    for (const key of STANDARD_KEYS)
      expect(plan.activities.filter((a) => a.standardKey === key)).toHaveLength(1);
  });
});
