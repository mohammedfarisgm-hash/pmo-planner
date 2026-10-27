import { describe, expect, it } from "vitest";
import { mergeSectionActivities, planFromAI } from "@/lib/plan/from-ai";
import { findCycle } from "@/lib/plan/graph";
import { hasErrors, validatePlan } from "@/lib/plan/ops";
import { missingStandardKeys, STANDARD_KEYS } from "@/lib/plan/standard";
import { generateWbsSchema, type AIActivity, type GenerateWbsOutput } from "@/lib/ai/schema/wizard";

const ai = (key: string, over: Partial<AIActivity> = {}): AIActivity => ({
  key,
  parentKey: null,
  name: `Task ${key}`,
  description: "",
  deliverable: "Output",
  processGroup: "EXECUTING",
  durationO: 1,
  durationM: 2,
  durationP: 3,
  effortHours: null,
  ownerRole: "Lead",
  isMilestone: false,
  isGate: false,
  dependsOn: [],
  ...over,
});
const out = (...ws: AIActivity[][]): GenerateWbsOutput => ({
  workstreams: ws.map((acts, i) => ({
    name: `Stream ${i + 1}`,
    description: "",
    activities: acts,
  })),
});
const three = (extra: AIActivity[] = []) =>
  out(
    [ai("a"), ai("b", { dependsOn: [{ key: "a", type: "FS", lagDays: 0 }] }), ...extra],
    [ai("c")],
    [ai("d")]
  );
const find = (p: ReturnType<typeof planFromAI>["plan"], name: string) =>
  p.activities.find((a) => a.name === name)!;

describe("planFromAI: happy path", () => {
  it("builds ids, WBS codes and dependencies, then adds every PMBOK item and gate", () => {
    const { plan, report } = planFromAI(three());
    expect(report.repairs).toEqual([]);
    expect(missingStandardKeys(plan)).toEqual([]);
    expect(plan.activities.filter((a) => a.isGate)).toHaveLength(4);
    expect(find(plan, "Task b").dependencies).toEqual([
      { predecessorId: find(plan, "Task a").id, type: "FS", lagDays: 0 },
    ]);
    expect(find(plan, "Task a").wbsCode).toMatch(/^\d+\.\d+$/);
    expect(hasErrors(validatePlan(plan, STANDARD_KEYS))).toBe(false);
    expect(plan.activities.some((a) => /^[a-d]$/.test(a.id))).toBe(false); // model keys never become ids
  });
  it("keeps the model's own dependency types and lag, including lead", () => {
    const { plan } = planFromAI(
      three([
        ai("x", {
          dependsOn: [
            { key: "a", type: "SS", lagDays: 3 },
            { key: "b", type: "FF", lagDays: -1 },
          ],
        }),
      ])
    );
    expect(find(plan, "Task x").dependencies.map((d) => [d.type, d.lagDays])).toEqual([
      ["SS", 3],
      ["FF", -1],
    ]);
  });
  it("nests children under a parent in the same workstream", () => {
    const { plan } = planFromAI(
      out(
        [ai("p"), ai("k1", { parentKey: "p" }), ai("k2", { parentKey: "p" })],
        [ai("c")],
        [ai("d")]
      )
    );
    expect(find(plan, "Task k1").parentId).toBe(find(plan, "Task p").id);
    expect(find(plan, "Task k1").wbsCode.startsWith(find(plan, "Task p").wbsCode + ".")).toBe(true);
  });
});

describe("planFromAI: repairs untrusted model output", () => {
  it("drops dependencies on unknown keys and self-links, and reports it", () => {
    const { plan, report } = planFromAI(
      three([
        ai("x", {
          dependsOn: [
            { key: "ghost", type: "FS", lagDays: 0 },
            { key: "x", type: "FS", lagDays: 0 },
            { key: "a", type: "FS", lagDays: 0 },
          ],
        }),
      ])
    );
    expect(find(plan, "Task x").dependencies).toHaveLength(1);
    expect(report.repairs.join(" ")).toMatch(/unknown activity/);
    expect(report.repairs.join(" ")).toMatch(/self-dependency/);
  });
  it("removes circular dependencies so the plan validates", () => {
    const { plan, report } = planFromAI(
      out(
        [
          ai("a", { dependsOn: [{ key: "c", type: "FS", lagDays: 0 }] }),
          ai("b", { dependsOn: [{ key: "a", type: "FS", lagDays: 0 }] }),
          ai("c", { dependsOn: [{ key: "b", type: "FS", lagDays: 0 }] }),
        ],
        [ai("d")],
        [ai("e")]
      )
    );
    expect(findCycle(plan.activities)).toBeNull();
    expect(report.repairs.some((r) => /circular/i.test(r))).toBe(true);
    expect(hasErrors(validatePlan(plan, STANDARD_KEYS))).toBe(false);
  });
  it("breaks several independent cycles and a long ring", () => {
    const ring = Array.from({ length: 30 }, (_, i) =>
      ai(`r${i}`, { dependsOn: [{ key: `r${(i + 29) % 30}`, type: "FS", lagDays: 0 }] })
    );
    const two = [
      ai("p", { dependsOn: [{ key: "q", type: "FS", lagDays: 0 }] }),
      ai("q", { dependsOn: [{ key: "p", type: "FS", lagDays: 0 }] }),
    ];
    const { plan } = planFromAI(out(ring, two, [ai("z")]));
    expect(findCycle(plan.activities)).toBeNull();
    expect(plan.activities.filter((a) => a.name.startsWith("Task r"))).toHaveLength(30); // nothing deleted
  });
  it("fixes inverted durations and negative values", () => {
    const { plan } = planFromAI(
      three([
        ai("x", { durationO: 9, durationM: 4, durationP: 2 }),
        ai("y", { durationO: -3, durationM: -1, durationP: -2 }),
      ])
    );
    for (const n of ["Task x", "Task y"]) {
      const a = find(plan, n);
      expect(a.durationO).toBeLessThanOrEqual(a.durationM);
      expect(a.durationM).toBeLessThanOrEqual(a.durationP);
      expect(a.durationO).toBeGreaterThanOrEqual(0);
    }
  });
  it("forces zero duration on milestones, and makes gates milestones", () => {
    const { plan } = planFromAI(
      three([
        ai("m", { isMilestone: true, durationM: 5, durationP: 9 }),
        ai("g", { isGate: true, durationM: 3 }),
      ])
    );
    expect(find(plan, "Task m")).toMatchObject({
      isMilestone: true,
      durationO: 0,
      durationM: 0,
      durationP: 0,
    });
    expect(find(plan, "Task g")).toMatchObject({ isGate: true, isMilestone: true, durationM: 0 });
  });
  it("ignores duplicate keys instead of corrupting the plan", () => {
    const { plan, report } = planFromAI(three([ai("a", { name: "Duplicate of a" })]));
    expect(plan.activities.some((a) => a.name === "Duplicate of a")).toBe(false);
    expect(report.repairs.join(" ")).toMatch(/duplicate activity key/i);
  });
  it("moves activities with an unknown, cross-workstream or looping parent to the top level", () => {
    const { plan, report } = planFromAI(
      out(
        [
          ai("a", { parentKey: "ghost" }),
          ai("l1", { parentKey: "l2" }),
          ai("l2", { parentKey: "l1" }),
        ],
        [ai("c", { parentKey: "a" })],
        [ai("d")]
      )
    );
    expect(find(plan, "Task a").parentId).toBeNull();
    expect(find(plan, "Task c").parentId).toBeNull();
    const l1 = find(plan, "Task l1");
    const l2 = find(plan, "Task l2");
    expect(l1.parentId === null || l2.parentId === null).toBe(true);
    expect(report.repairs.length).toBeGreaterThanOrEqual(3);
    expect(hasErrors(validatePlan(plan, STANDARD_KEYS))).toBe(false);
  });
  it("a model that already includes standard items does not get duplicates", () => {
    const { plan } = planFromAI(
      out(
        [
          ai("a", { name: "Project Charter", processGroup: "INITIATING" }),
          ai("b", { name: "Risk Register", processGroup: "PLANNING" }),
        ],
        [ai("c")],
        [ai("d")]
      )
    );
    expect(plan.activities.filter((a) => a.name === "Project Charter")).toHaveLength(1);
    expect(plan.activities.filter((a) => a.name === "Risk Register")).toHaveLength(1);
    expect(find(plan, "Project Charter").standardKey).toBe("PROJECT_CHARTER");
  });
  it("never carries dates (model output has no date fields to pass through)", () => {
    const { plan } = planFromAI(three());
    const keys = new Set(plan.activities.flatMap((a) => Object.keys(a)));
    expect([...keys].some((k) => /date|start|finish/i.test(k))).toBe(false);
  });
});

describe("generateWbsSchema", () => {
  it("rejects too few workstreams, empty workstreams and bad enums", () => {
    expect(generateWbsSchema.safeParse(out([ai("a")])).success).toBe(false); // < 3 workstreams
    expect(
      generateWbsSchema.safeParse({
        workstreams: [
          { name: "x", description: "", activities: [] },
          { name: "y", description: "", activities: [] },
          { name: "z", description: "", activities: [] },
        ],
      }).success
    ).toBe(false);
    const bad = three();
    (bad.workstreams[0].activities[0] as { processGroup: string }).processGroup = "NOPE";
    expect(generateWbsSchema.safeParse(bad).success).toBe(false);
  });
  it("accepts well-formed output", () => {
    expect(generateWbsSchema.safeParse(three()).success).toBe(true);
  });
});

describe("mergeSectionActivities", () => {
  const base = () => planFromAI(three()).plan;
  it("adds new work to the chosen workstream, linking to existing activities by key", () => {
    const plan = base();
    const a = find(plan, "Task a");
    const keyToId = new Map([["e1", a.id]]);
    const { plan: merged, addedIds } = mergeSectionActivities(
      plan,
      [ai("n1", { name: "New work", dependsOn: [{ key: "e1", type: "FS", lagDays: 1 }] })],
      a.workstreamId,
      keyToId
    );
    const added = merged.activities.find((x) => x.id === addedIds[0])!;
    expect(added.workstreamId).toBe(a.workstreamId);
    expect(added.dependencies).toEqual([{ predecessorId: a.id, type: "FS", lagDays: 1 }]);
    expect(merged.activities.length).toBe(plan.activities.length + 1);
    expect(hasErrors(validatePlan(merged, STANDARD_KEYS))).toBe(false);
  });
  it("cannot create a cycle with existing work", () => {
    const plan = base();
    const a = find(plan, "Task a");
    const b = find(plan, "Task b");
    const keyToId = new Map([
      ["e1", a.id],
      ["e2", b.id],
    ]);
    // new activity sits between b and a, but a already precedes b via b.dependsOn(a): link new<-b and a<-new would loop
    const { plan: merged } = mergeSectionActivities(
      plan,
      [ai("n1", { name: "Loop maker", dependsOn: [{ key: "e2", type: "FS", lagDays: 0 }] })],
      a.workstreamId,
      keyToId
    );
    expect(findCycle(merged.activities)).toBeNull();
  });
  it("a new activity can never claim a standard key", () => {
    const plan = base();
    const ws = plan.workstreams[0].id;
    const { plan: merged, addedIds } = mergeSectionActivities(
      plan,
      [ai("n1", { name: "Project Charter" })],
      ws,
      new Map()
    );
    expect(merged.activities.find((x) => x.id === addedIds[0])!.standardKey).toBeNull();
  });
});
