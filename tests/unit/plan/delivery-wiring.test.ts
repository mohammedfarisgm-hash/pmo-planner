import { describe, expect, it } from "vitest";
import { findCycle } from "@/lib/plan/graph";
import { renumber } from "@/lib/plan/ops";
import { ensureStandardItems, GATE_KEYS } from "@/lib/plan/standard";
import type { Plan, PlanActivity } from "@/lib/plan/types";

const act = (id: string, name: string, over: Partial<PlanActivity> = {}): PlanActivity => ({
  id,
  workstreamId: "w1",
  parentId: null,
  wbsCode: "",
  name,
  description: "",
  deliverable: "",
  processGroup: "EXECUTING",
  durationO: 1,
  durationM: 1,
  durationP: 1,
  effortHours: null,
  ownerRole: "PM",
  isMilestone: false,
  isGate: false,
  standardKey: null,
  dependencies: [],
  ...over,
});
const fs = (id: string) => ({ predecessorId: id, type: "FS" as const, lagDays: 0 });

/** A plan the way the updated prompt asks for: delivery days AFTER Go-Live Approval. */
function eventPlan(): Plan {
  return {
    workstreams: [{ id: "w1", name: "Event", description: "" }],
    activities: [
      act("prep", "Book the venue"),
      act("goLive", "Go-Live Approval", {
        isGate: true,
        isMilestone: true,
        durationO: 0,
        durationM: 0,
        durationP: 0,
        dependencies: [fs("prep")],
      }),
      act("d1", "Execute Day 1", { dependencies: [fs("goLive")] }),
      act("d2", "Execute Day 2", { dependencies: [fs("d1")] }),
      act("down", "Event tear-down and handover", { dependencies: [fs("d2")] }),
    ],
  };
}

describe("delivery activities after Go-Live Approval", () => {
  const out = ensureStandardItems(renumber(eventPlan()));
  const byKey = (k: string) => out.activities.find((a) => a.standardKey === k)!;
  const dependsOn = (a: PlanActivity, id: string) =>
    a.dependencies.some((d) => d.predecessorId === id);

  it("adopts the AI's own Go-Live Approval gate", () => {
    expect(byKey(GATE_KEYS.golive).id).toBe("goLive");
  });

  it("keeps the delivery days AFTER the gate (no cycle, no 'go-live after the event')", () => {
    expect(findCycle(out.activities)).toBeNull();
    const goLive = byKey(GATE_KEYS.golive);
    expect(dependsOn(goLive, "d1")).toBe(false);
    expect(dependsOn(goLive, "d2")).toBe(false);
    expect(dependsOn(goLive, "down")).toBe(false);
    expect(dependsOn(goLive, "prep")).toBe(true);
  });

  it("makes Lessons Learned and Formal Closure wait for every delivery activity", () => {
    for (const key of ["LESSONS_LEARNED", "FORMAL_CLOSURE"]) {
      const item = byKey(key);
      expect(dependsOn(item, "goLive"), key).toBe(true);
      // The last delivery activity is enough through the chain, but the leaves are linked directly.
      expect(dependsOn(item, "down"), key).toBe(true);
    }
  });

  it("so the Closure Sign-off cannot come before the event has been delivered", () => {
    const closure = byKey(GATE_KEYS.closure);
    expect(dependsOn(closure, byKey("LESSONS_LEARNED").id)).toBe(true);
    expect(dependsOn(closure, byKey("FORMAL_CLOSURE").id)).toBe(true);
  });

  it("is stable when run again", () => {
    const again = ensureStandardItems(out);
    expect(again.activities.map((a) => [a.id, a.dependencies.length])).toEqual(
      out.activities.map((a) => [a.id, a.dependencies.length])
    );
  });

  it("a plan with no delivery activities is wired exactly as before", () => {
    const plain: Plan = {
      workstreams: [{ id: "w1", name: "W", description: "" }],
      activities: [act("a", "Do the work")],
    };
    const o = ensureStandardItems(renumber(plain));
    expect(findCycle(o.activities)).toBeNull();
    const lessons = o.activities.find((a) => a.standardKey === "LESSONS_LEARNED")!;
    const goLive = o.activities.find((a) => a.standardKey === GATE_KEYS.golive)!;
    expect(lessons.dependencies.map((d) => d.predecessorId)).toEqual([goLive.id]);
  });
});
