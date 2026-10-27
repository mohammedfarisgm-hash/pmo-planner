import { describe, expect, it } from "vitest";
import { assertAcyclic, CycleError, findCycle, wouldCreateCycle } from "@/lib/plan/graph";
import {
  addActivity,
  addWorkstream,
  deleteActivity,
  deleteWorkstream,
  descendantIds,
  hasErrors,
  indentActivity,
  moveActivity,
  normalizeDurations,
  outdentActivity,
  pertExpected,
  PlanOpError,
  planStats,
  removeDependency,
  renumber,
  setDependency,
  updateActivity,
  validatePlan,
} from "@/lib/plan/ops";
import {
  ensureStandardItems,
  GATE_KEYS,
  missingStandardKeys,
  STANDARD_ITEMS,
  STANDARD_KEYS,
} from "@/lib/plan/standard";
import type { Plan, PlanActivity } from "@/lib/plan/types";

const act = (id: string, over: Partial<PlanActivity> = {}): PlanActivity => ({
  id,
  workstreamId: "w1",
  parentId: null,
  wbsCode: "",
  name: `Act ${id}`,
  description: "",
  deliverable: "",
  processGroup: "EXECUTING",
  durationO: 1,
  durationM: 2,
  durationP: 3,
  effortHours: null,
  ownerRole: "Owner",
  isMilestone: false,
  isGate: false,
  standardKey: null,
  dependencies: [],
  ...over,
});
const dep = (p: string) => ({ predecessorId: p, type: "FS" as const, lagDays: 0 });
const base = (): Plan => ({
  workstreams: [
    { id: "w1", name: "One", description: "" },
    { id: "w2", name: "Two", description: "" },
  ],
  activities: [
    act("a"),
    act("b", { parentId: "a" }),
    act("c", { parentId: "a" }),
    act("d"),
    act("e", { workstreamId: "w2" }),
  ],
});
const codes = (p: Plan) => Object.fromEntries(p.activities.map((a) => [a.id, a.wbsCode]));

describe("cycle detection", () => {
  it("returns null for a DAG, including diamonds and disconnected parts", () => {
    const list = [
      { id: "1", dependencies: [] },
      { id: "2", dependencies: [dep("1")] },
      { id: "3", dependencies: [dep("1")] },
      { id: "4", dependencies: [dep("2"), dep("3")] },
      { id: "x", dependencies: [] },
    ];
    expect(findCycle(list)).toBeNull();
  });
  it("finds a self-loop, a 2-cycle and a long cycle", () => {
    expect(findCycle([{ id: "a", dependencies: [dep("a")] }])).toEqual(["a", "a"]);
    const two = findCycle([
      { id: "a", dependencies: [dep("b")] },
      { id: "b", dependencies: [dep("a")] },
    ])!;
    expect(two[0]).toBe(two.at(-1));
    expect(new Set(two)).toEqual(new Set(["a", "b"]));
    const ring = Array.from({ length: 50 }, (_, i) => ({
      id: `n${i}`,
      dependencies: [dep(`n${(i + 49) % 50}`)],
    }));
    expect(findCycle(ring)!.length).toBe(51);
  });
  it("handles a 20k-node chain without blowing the stack", () => {
    const chain = Array.from({ length: 20000 }, (_, i) => ({
      id: `n${i}`,
      dependencies: i ? [dep(`n${i - 1}`)] : [],
    }));
    expect(findCycle(chain)).toBeNull();
  });
  it("assertAcyclic names the cycle by WBS code and name", () => {
    const list = [
      { id: "a", wbsCode: "1.1", name: "Book venue", dependencies: [dep("b")] },
      { id: "b", wbsCode: "1.2", name: "Sign contract", dependencies: [dep("a")] },
    ];
    try {
      assertAcyclic(list);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CycleError);
      expect((e as Error).message).toMatch(/Circular dependency/);
      expect((e as Error).message).toContain("1.1 Book venue");
      expect((e as Error).message).toContain("1.2 Sign contract");
    }
  });
  it("wouldCreateCycle predicts direct, indirect and self cycles", () => {
    const list = [
      { id: "a", dependencies: [] },
      { id: "b", dependencies: [dep("a")] },
      { id: "c", dependencies: [dep("b")] },
    ];
    expect(wouldCreateCycle(list, "c", "a")).toBe(true); // a <- c would close a->b->c->a
    expect(wouldCreateCycle(list, "b", "a")).toBe(true);
    expect(wouldCreateCycle(list, "a", "a")).toBe(true);
    expect(wouldCreateCycle(list, "a", "c")).toBe(false);
  });
});

describe("renumber / WBS codes", () => {
  it("numbers workstreams 1..n and nests children", () => {
    const p = renumber(base());
    expect(codes(p)).toEqual({ a: "1.1", b: "1.1.1", c: "1.1.2", d: "1.2", e: "2.1" });
  });
  it("keeps children directly after their parent in the output order", () => {
    const messy: Plan = {
      ...base(),
      activities: [
        act("b", { parentId: "a" }),
        act("d"),
        act("a"),
        act("e", { workstreamId: "w2" }),
      ],
    };
    expect(renumber(messy).activities.map((a) => a.id)).toEqual(["d", "a", "b", "e"]);
  });
  it("never loses an orphan: it is kept and visibly flagged '?'", () => {
    const p = renumber({
      ...base(),
      activities: [...base().activities, act("o", { workstreamId: "ghost" })],
    });
    expect(p.activities.find((a) => a.id === "o")!.wbsCode).toBe("?");
  });
});

describe("editing operations", () => {
  it("addActivity appends, nests under a parent and inserts after a sibling's subtree", () => {
    let { plan, id } = addActivity(renumber(base()), { workstreamId: "w1" });
    expect(plan.activities.find((a) => a.id === id)!.wbsCode).toBe("1.3");
    ({ plan, id } = addActivity(plan, { workstreamId: "w1", parentId: "d" }));
    expect(plan.activities.find((a) => a.id === id)!.wbsCode).toBe("1.2.1");
    ({ plan, id } = addActivity(plan, { workstreamId: "w1", afterId: "a" }));
    // inserted after a's whole subtree (a, b, c), so it becomes 1.2 and d shifts to 1.3
    expect(plan.activities.find((a) => a.id === id)!.wbsCode).toBe("1.2");
    expect(plan.activities.find((a) => a.id === "d")!.wbsCode).toBe("1.3");
  });
  it("addActivity rejects unknown workstream or parent", () => {
    expect(() => addActivity(base(), { workstreamId: "nope" })).toThrow(PlanOpError);
    expect(() => addActivity(base(), { workstreamId: "w1", parentId: "nope" })).toThrow(
      PlanOpError
    );
  });
  it("a new milestone gets zero duration", () => {
    const { plan, id } = addActivity(base(), { workstreamId: "w1", fields: { isMilestone: true } });
    const m = plan.activities.find((a) => a.id === id)!;
    expect([m.durationO, m.durationM, m.durationP]).toEqual([0, 0, 0]);
  });
  it("deleteActivity removes the whole subtree and cleans dependencies pointing at it", () => {
    const p = renumber({
      ...base(),
      activities: base().activities.map((a) =>
        a.id === "d" ? { ...a, dependencies: [dep("b"), dep("e")] } : a
      ),
    });
    const out = deleteActivity(p, "a");
    expect(out.activities.map((a) => a.id).sort()).toEqual(["d", "e"]);
    expect(
      out.activities.find((a) => a.id === "d")!.dependencies.map((d) => d.predecessorId)
    ).toEqual(["e"]);
    expect(codes(out)).toEqual({ d: "1.1", e: "2.1" });
  });
  it("PMBOK standard items cannot be deleted, directly or via a parent/workstream", () => {
    const p = renumber({
      ...base(),
      activities: base().activities.map((a) => (a.id === "b" ? { ...a, standardKey: "WBS" } : a)),
    });
    expect(() => deleteActivity(p, "b")).toThrow(/required PMBOK/);
    expect(() => deleteActivity(p, "a")).toThrow(/required PMBOK/);
    expect(() => deleteWorkstream(p, "w1")).toThrow(/required PMBOK/);
    expect(deleteWorkstream(p, "w2").workstreams).toHaveLength(1);
  });
  it("standardKey cannot be altered through updateActivity", () => {
    const p = renumber(base());
    const out = updateActivity(p, "a", { standardKey: "WBS" });
    expect(out.activities.find((a) => a.id === "a")!.standardKey).toBeNull();
  });
  it("rejects empty names", () => {
    expect(() => updateActivity(base(), "a", { name: "  " })).toThrow(PlanOpError);
  });
  it("addWorkstream renumbers; deleteWorkstream removes its activities and links to them", () => {
    const p = addWorkstream(renumber(base()), "Three");
    expect(p.workstreams.map((w) => w.name)).toEqual(["One", "Two", "Three"]);
    const linked = {
      ...p,
      activities: p.activities.map((a) => (a.id === "d" ? { ...a, dependencies: [dep("e")] } : a)),
    };
    const out = deleteWorkstream(linked, "w2");
    expect(out.activities.some((a) => a.id === "e")).toBe(false);
    expect(out.activities.find((a) => a.id === "d")!.dependencies).toEqual([]);
  });
});

describe("move / reparent / indent / outdent", () => {
  it("reorders among siblings", () => {
    const out = moveActivity(renumber(base()), "d", {
      workstreamId: "w1",
      parentId: null,
      index: 0,
    });
    expect(codes(out)).toMatchObject({ d: "1.1", a: "1.2", b: "1.2.1", c: "1.2.2" });
  });
  it("moves a subtree with its children, and across workstreams", () => {
    const out = moveActivity(renumber(base()), "a", {
      workstreamId: "w2",
      parentId: null,
      index: 0,
    });
    expect(
      out.activities
        .filter((a) => ["a", "b", "c"].includes(a.id))
        .every((a) => a.workstreamId === "w2")
    ).toBe(true);
    expect(codes(out)).toMatchObject({ a: "2.1", b: "2.1.1", c: "2.1.2", e: "2.2" });
    expect(codes(out).d).toBe("1.1");
  });
  it("reparents under another activity", () => {
    const out = moveActivity(renumber(base()), "d", {
      workstreamId: "w1",
      parentId: "a",
      index: 1,
    });
    expect(codes(out)).toMatchObject({ a: "1.1", b: "1.1.1", d: "1.1.2", c: "1.1.3" });
  });
  it("refuses to move an activity inside itself or its descendants", () => {
    expect(() =>
      moveActivity(renumber(base()), "a", { workstreamId: "w1", parentId: "b", index: 0 })
    ).toThrow(/inside itself/);
    expect(() =>
      moveActivity(renumber(base()), "a", { workstreamId: "w1", parentId: "a", index: 0 })
    ).toThrow(PlanOpError);
  });
  it("preserves dependencies when moving", () => {
    const p = renumber({
      ...base(),
      activities: base().activities.map((a) =>
        a.id === "d" ? { ...a, dependencies: [dep("a")] } : a
      ),
    });
    const out = moveActivity(p, "d", { workstreamId: "w2", parentId: null, index: 0 });
    expect(out.activities.find((a) => a.id === "d")!.dependencies).toEqual([dep("a")]);
  });
  it("indent nests under the previous sibling; outdent returns it after its parent", () => {
    const indented = indentActivity(renumber(base()), "d");
    expect(codes(indented).d).toBe("1.1.3");
    const outdented = outdentActivity(indented, "d");
    expect(codes(outdented).d).toBe("1.2");
    expect(() => indentActivity(renumber(base()), "a")).toThrow(/previous activity/);
    expect(() => outdentActivity(renumber(base()), "a")).toThrow(/top level/);
  });
  it("descendantIds is complete and excludes the node itself", () => {
    expect([...descendantIds(base(), "a")].sort()).toEqual(["b", "c"]);
  });
});

describe("dependencies", () => {
  it("adds, edits (type/lag) and removes a link", () => {
    let p = renumber(base());
    p = setDependency(p, "d", { predecessorId: "a", type: "FS", lagDays: 0 });
    p = setDependency(p, "d", { predecessorId: "a", type: "SS", lagDays: 2 });
    expect(p.activities.find((a) => a.id === "d")!.dependencies).toEqual([
      { predecessorId: "a", type: "SS", lagDays: 2 },
    ]);
    p = removeDependency(p, "d", "a");
    expect(p.activities.find((a) => a.id === "d")!.dependencies).toEqual([]);
  });
  it("allows lead (negative lag) and rejects fractional lag", () => {
    const p = setDependency(renumber(base()), "d", { predecessorId: "a", type: "FS", lagDays: -2 });
    expect(p.activities.find((a) => a.id === "d")!.dependencies[0].lagDays).toBe(-2);
    expect(() =>
      setDependency(renumber(base()), "d", { predecessorId: "a", type: "FS", lagDays: 1.5 })
    ).toThrow(PlanOpError);
  });
  it("blocks circular and self dependencies with a message naming the activities", () => {
    let p = renumber(base());
    p = setDependency(p, "d", { predecessorId: "a", type: "FS", lagDays: 0 });
    expect(() => setDependency(p, "a", { predecessorId: "d", type: "FS", lagDays: 0 })).toThrow(
      /Circular dependency.*Act d/
    );
    expect(() => setDependency(p, "d", { predecessorId: "d", type: "FS", lagDays: 0 })).toThrow(
      /itself/
    );
    p = setDependency(p, "e", { predecessorId: "d", type: "FS", lagDays: 0 });
    expect(() => setDependency(p, "a", { predecessorId: "e", type: "FS", lagDays: 0 })).toThrow(
      /Circular/
    );
  });
});

describe("durations and PERT", () => {
  it("PERT = (O + 4M + P) / 6", () => {
    expect(pertExpected(2, 4, 12)).toBeCloseTo(5, 10);
    expect(pertExpected(0, 0, 0)).toBe(0);
    expect(pertExpected(1, 2, 3)).toBe(2);
  });
  it("normalizeDurations keeps O <= M <= P around the value just edited", () => {
    expect(normalizeDurations({ durationO: 3, durationM: 2, durationP: 4 }, "durationM")).toEqual({
      durationO: 2,
      durationM: 2,
      durationP: 4,
    });
    expect(normalizeDurations({ durationO: 5, durationM: 2, durationP: 3 }, "durationO")).toEqual({
      durationO: 5,
      durationM: 5,
      durationP: 5,
    });
    expect(normalizeDurations({ durationO: 1, durationM: 6, durationP: 3 }, "durationP")).toEqual({
      durationO: 1,
      durationM: 3,
      durationP: 3,
    });
  });
  it("updateActivity applies it, and milestone/gate toggles adjust durations", () => {
    let p = updateActivity(renumber(base()), "d", { durationM: 10 });
    const d = p.activities.find((a) => a.id === "d")!;
    expect(d.durationO).toBeLessThanOrEqual(d.durationM);
    expect(d.durationP).toBeGreaterThanOrEqual(10);
    p = updateActivity(p, "d", { isMilestone: true });
    expect(p.activities.find((a) => a.id === "d")).toMatchObject({
      durationO: 0,
      durationM: 0,
      durationP: 0,
    });
    p = updateActivity(p, "d", { isMilestone: false });
    expect(p.activities.find((a) => a.id === "d")!.durationM).toBeGreaterThan(0);
    p = updateActivity(p, "d", { isGate: true });
    expect(p.activities.find((a) => a.id === "d")).toMatchObject({
      isMilestone: true,
      durationM: 0,
    });
  });
});

describe("validatePlan", () => {
  it("accepts a clean plan", () => {
    const p = renumber(base());
    expect(hasErrors(validatePlan(p))).toBe(false);
  });
  const codesOf = (p: Plan, req: string[] = []) =>
    validatePlan(p, req)
      .filter((i) => i.severity === "error")
      .map((i) => i.code);
  it("reports structural errors", () => {
    const p = renumber(base());
    const bad = (patch: Partial<PlanActivity>, id = "d") => ({
      ...p,
      activities: p.activities.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    });
    expect(codesOf(bad({ durationO: 5, durationM: 2 }))).toContain("DURATION_ORDER");
    expect(codesOf(bad({ isMilestone: true, durationM: 2, durationP: 3 }))).toContain(
      "MILESTONE_DURATION"
    );
    expect(codesOf(bad({ isGate: true }))).toContain("GATE_NOT_MILESTONE");
    expect(codesOf(bad({ durationO: 0, durationM: 0, durationP: 0 }))).toContain("ZERO_DURATION");
    expect(codesOf(bad({ workstreamId: "ghost" }))).toContain("UNKNOWN_WORKSTREAM");
    expect(codesOf(bad({ parentId: "ghost" }))).toContain("UNKNOWN_PARENT");
    expect(codesOf(bad({ parentId: "e" }))).toContain("PARENT_WORKSTREAM");
    expect(codesOf(bad({ dependencies: [dep("d")] }))).toContain("SELF_DEPENDENCY");
    expect(codesOf(bad({ dependencies: [dep("ghost")] }))).toContain("UNKNOWN_PREDECESSOR");
    expect(codesOf(bad({ dependencies: [dep("a"), dep("a")] }))).toContain("DUP_DEPENDENCY");
  });
  it("detects hierarchy loops and circular dependencies, naming the cycle", () => {
    const p = renumber(base());
    const loop = {
      ...p,
      activities: p.activities.map((a) => (a.id === "a" ? { ...a, parentId: "b" } : a)),
    };
    expect(codesOf(loop)).toContain("HIERARCHY_CYCLE");
    const cyc = {
      ...p,
      activities: p.activities.map((a) =>
        a.id === "d"
          ? { ...a, dependencies: [dep("e")] }
          : a.id === "e"
            ? { ...a, dependencies: [dep("d")] }
            : a
      ),
    };
    const issue = validatePlan(cyc).find((i) => i.code === "CIRCULAR_DEPENDENCY");
    expect(issue?.message).toMatch(/Circular dependency/);
  });
  it("flags duplicate ids and missing required standard items", () => {
    const p = renumber(base());
    expect(codesOf({ ...p, activities: [...p.activities, act("a")] })).toContain("DUP_ACTIVITY");
    expect(codesOf(p, ["PROJECT_CHARTER"])).toContain("MISSING_STANDARD");
  });
  it("warnings do not block", () => {
    const p = renumber({
      ...base(),
      activities: base().activities.map((a) => (a.id === "d" ? { ...a, ownerRole: "" } : a)),
    });
    const issues = validatePlan(p);
    expect(issues.some((i) => i.code === "NO_OWNER")).toBe(true);
    expect(hasErrors(issues)).toBe(false);
  });
});

describe("planStats", () => {
  it("counts leaves, milestones, gates and PERT totals", () => {
    const p = renumber({
      ...base(),
      activities: [
        ...base().activities,
        act("g", { isMilestone: true, isGate: true, durationO: 0, durationM: 0, durationP: 0 }),
      ],
    });
    const s = planStats(p);
    expect(s).toMatchObject({ workstreams: 2, activities: 6, milestones: 1, gates: 1 });
    expect(s.leafTasks).toBe(4); // b, c, d, e
    expect(s.totalMostLikelyDays).toBe(8);
    expect(s.totalPertDays).toBeCloseTo(8, 10);
  });
});

describe("PMBOK standard artifacts and gates", () => {
  const emptyPlan = (): Plan => ({
    workstreams: [{ id: "w1", name: "Venue", description: "" }],
    activities: [
      act("t1", { processGroup: "EXECUTING" }),
      act("t2", { processGroup: "EXECUTING", dependencies: [dep("t1")] }),
      act("p1", { processGroup: "PLANNING" }),
    ],
  });

  it("lists every PMBOK item the brief requires", () => {
    const names = STANDARD_ITEMS.map((s) => s.name);
    for (const required of [
      "Project Charter",
      "Stakeholder Register",
      "Scope Statement",
      "Work Breakdown Structure",
      "Schedule & Budget Baseline",
      "Risk Register",
      "Communication Plan",
      "Change Control",
      "Status Reporting",
      "Lessons Learned",
      "Formal Closure & Handover",
    ]) {
      expect(names).toContain(required);
    }
    for (const gate of [
      "Charter Sign-off",
      "Plan Approval",
      "Go-Live Approval",
      "Closure Sign-off",
    ])
      expect(names).toContain(gate);
  });
  it("adds all missing items to a Project Management workstream, once", () => {
    const out = ensureStandardItems(renumber(emptyPlan()));
    expect(missingStandardKeys(out)).toEqual([]);
    expect(out.workstreams[0].name).toBe("Project Management");
    expect(out.activities.filter((a) => a.standardKey).length).toBe(STANDARD_KEYS.length);
    expect(out.activities.filter((a) => a.isGate).length).toBe(4);
    const twice = ensureStandardItems(out);
    expect(twice.activities.filter((a) => a.standardKey).length).toBe(STANDARD_KEYS.length);
    expect(twice.workstreams).toHaveLength(out.workstreams.length);
  });
  it("adopts an existing item by name instead of duplicating it, and keeps the user's workstream", () => {
    const p = renumber({
      ...emptyPlan(),
      activities: [
        ...emptyPlan().activities,
        act("pc", { name: "project charter", processGroup: "INITIATING", workstreamId: "w1" }),
      ],
    });
    const out = ensureStandardItems(p);
    expect(out.activities.filter((a) => a.name.toLowerCase() === "project charter")).toHaveLength(
      1
    );
    expect(out.activities.find((a) => a.id === "pc")!.standardKey).toBe("PROJECT_CHARTER");
  });
  it("wires the gate chain: charter -> plan -> go-live -> closure, with a valid acyclic plan", () => {
    const out = ensureStandardItems(renumber(emptyPlan()));
    const byKey = (k: string) => out.activities.find((a) => a.standardKey === k)!;
    const preds = (k: string) => new Set(byKey(k).dependencies.map((d) => d.predecessorId));
    expect(preds(GATE_KEYS.charter).has(byKey("PROJECT_CHARTER").id)).toBe(true);
    expect(preds(GATE_KEYS.charter).has(byKey("STAKEHOLDER_REGISTER").id)).toBe(true);
    expect(preds(GATE_KEYS.plan).has(byKey("WBS").id)).toBe(true);
    expect(preds(GATE_KEYS.plan).has(out.activities.find((a) => a.id === "p1")!.id)).toBe(true); // user's planning task gates plan approval
    expect(preds(GATE_KEYS.golive).has(out.activities.find((a) => a.id === "t2")!.id)).toBe(true); // last executing leaf
    expect(preds(GATE_KEYS.closure).has(byKey(GATE_KEYS.golive).id)).toBe(true);
    expect(preds("FORMAL_CLOSURE").has(byKey(GATE_KEYS.golive).id)).toBe(true);
    expect(
      out.activities
        .find((a) => a.id === "t1")!
        .dependencies.some((d) => d.predecessorId === byKey(GATE_KEYS.plan).id)
    ).toBe(true); // execution starts after plan approval
    expect(findCycle(out.activities)).toBeNull();
    expect(hasErrors(validatePlan(out, STANDARD_KEYS))).toBe(false);
  });
  it("gates are zero-duration milestones with an approver role", () => {
    const out = ensureStandardItems(renumber(emptyPlan()));
    for (const g of out.activities.filter((a) => a.isGate)) {
      expect(g).toMatchObject({ isMilestone: true, durationO: 0, durationM: 0, durationP: 0 });
      expect(g.ownerRole.length).toBeGreaterThan(0);
    }
  });
  it("never removes existing dependencies and adds no new cycle, even when the model's own links are circular", () => {
    // Adversarial AI output: the charter depends on a late executing task, which closes a loop
    // once the standard chain exists. The input is already cyclic; validation (not this function) rejects it.
    const out1 = ensureStandardItems(renumber(emptyPlan()));
    const charter = out1.activities.find((a) => a.standardKey === "PROJECT_CHARTER")!;
    const adversarial: Plan = {
      ...out1,
      activities: out1.activities.map((a) =>
        a.id === charter.id ? { ...a, dependencies: [dep("t2")] } : a
      ),
    };
    const before = new Set(
      adversarial.activities.flatMap((a) => a.dependencies.map((d) => `${d.predecessorId}>${a.id}`))
    );
    const out2 = ensureStandardItems(adversarial);
    const after = new Set(
      out2.activities.flatMap((a) => a.dependencies.map((d) => `${d.predecessorId}>${a.id}`))
    );
    for (const edge of before) expect(after.has(edge)).toBe(true); // nothing removed
    expect(hasErrors(validatePlan(adversarial))).toBe(true); // the bad input is caught by validation
    expect(validatePlan(adversarial).some((i) => i.code === "CIRCULAR_DEPENDENCY")).toBe(true);
  });
  it("on an acyclic plan with a hostile extra link, it still produces an acyclic result", () => {
    const hostile: Plan = {
      ...renumber(emptyPlan()),
      activities: renumber(emptyPlan()).activities.map((a) =>
        a.id === "p1" ? { ...a, dependencies: [dep("t2")] } : a
      ),
    };
    expect(findCycle(hostile.activities)).toBeNull();
    const out = ensureStandardItems(hostile);
    expect(findCycle(out.activities)).toBeNull();
    expect(
      out.activities.find((a) => a.id === "p1")!.dependencies.some((d) => d.predecessorId === "t2")
    ).toBe(true);
  });
  it("PM-standard items cannot be removed by the editor but can be renamed/edited", () => {
    const out = ensureStandardItems(renumber(emptyPlan()));
    const wbs = out.activities.find((a) => a.standardKey === "WBS")!;
    expect(() => deleteActivity(out, wbs.id)).toThrow(/required PMBOK/);
    const renamed = updateActivity(out, wbs.id, { name: "Event WBS" });
    expect(renamed.activities.find((a) => a.id === wbs.id)).toMatchObject({
      name: "Event WBS",
      standardKey: "WBS",
    });
  });
});

describe("id remapping after autosave", () => {
  it("swaps temporary ids for saved ids everywhere, keeping edits made since the save", async () => {
    const { idRemap, applyIdRemap } = await import("@/lib/plan/ops");
    const sent = renumber({
      workstreams: [{ id: "new-ws-1", name: "S", description: "" }],
      activities: [
        act("new-a", { workstreamId: "new-ws-1" }),
        act("new-b", { workstreamId: "new-ws-1", parentId: "new-a", dependencies: [dep("new-a")] }),
      ],
    });
    const saved: Plan = {
      workstreams: [{ id: "db-ws", name: "S", description: "" }],
      activities: sent.activities.map((a, i) => ({ ...a, id: i === 0 ? "db-a" : "db-b" })),
    };
    // user kept typing after the save started
    const current: Plan = {
      ...sent,
      activities: sent.activities.map((a) =>
        a.id === "new-b" ? { ...a, name: "Typed after save" } : a
      ),
    };
    const out = applyIdRemap(current, idRemap(sent, saved));
    expect(out.workstreams[0].id).toBe("db-ws");
    const b = out.activities.find((a) => a.id === "db-b")!;
    expect(b).toMatchObject({ name: "Typed after save", workstreamId: "db-ws", parentId: "db-a" });
    expect(b.dependencies[0].predecessorId).toBe("db-a");
    expect(out.activities.some((a) => a.id.startsWith("new-"))).toBe(false);
  });
  it("rows added after the save started keep their temporary id", async () => {
    const { idRemap, applyIdRemap } = await import("@/lib/plan/ops");
    const sent = renumber({
      workstreams: [{ id: "w", name: "S", description: "" }],
      activities: [act("new-a", { workstreamId: "w" })],
    });
    const saved: Plan = {
      workstreams: sent.workstreams,
      activities: [{ ...sent.activities[0], id: "db-a" }],
    };
    const current: Plan = {
      ...sent,
      activities: [...sent.activities, act("new-late", { workstreamId: "w" })],
    };
    const out = applyIdRemap(current, idRemap(sent, saved));
    expect(out.activities.map((a) => a.id)).toEqual(["db-a", "new-late"]);
  });
});
