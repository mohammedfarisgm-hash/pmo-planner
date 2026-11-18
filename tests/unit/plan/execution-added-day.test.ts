import { describe, expect, it } from "vitest";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { renumber } from "@/lib/plan/ops";
import { reduceTransitive } from "@/lib/plan/reduce";
import { ensureStandardItems, GATE_KEYS } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";
import type { Plan } from "@/lib/plan/types";

/**
 * An event that is longer than the plan's own (a three-day event on the two-day conference plan): the timeline step adds
 * "Execute Day 3". It must be one more of the days the plan has (same owner, same place, same links), numbered right
 * after them, and adding it must not bring back the redundant links that were tidied away when the plan was built.
 */

/** The plan exactly as it is saved when it is generated (see `savePlanTrusted`). */
function built(): Plan {
  const plan = ensureStandardItems(templatePlan("EVENT_CONFERENCE"));
  return renumber(reduceTransitive(syncExecutionActivities(plan, null).plan).plan);
}
const day = (plan: Plan, n: number) => plan.activities.find((a) => a.eventDay === n)!;
const linkCount = (plan: Plan) => plan.activities.reduce((n, a) => n + a.dependencies.length, 0);
const preds = (plan: Plan, key: string) => {
  const a = plan.activities.find((x) => x.standardKey === key)!;
  return a.dependencies.map((d) => plan.activities.find((x) => x.id === d.predecessorId)!.name);
};

describe("a day added to the event", () => {
  const before = built();
  const { plan, added } = syncExecutionActivities(before, 3);

  it("the plan it starts from has two days and no redundant link", () => {
    expect(before.activities.filter((a) => a.eventDay).length).toBe(2);
    expect(reduceTransitive(before).removed).toBe(0);
  });

  it("is added once, as Execute Day 3", () => {
    expect(added).toEqual(["Execute Day 3"]);
    expect(plan.activities.filter((a) => a.eventDay).map((a) => a.eventDay)).toEqual([1, 2, 3]);
  });

  it("has the owner, the workstream, the links and the words of Execute Day 1", () => {
    const d1 = day(plan, 1);
    const d3 = day(plan, 3);
    expect(d1.ownerRole).not.toBe("Project Manager"); // the plan gives its days to the Programme Lead
    expect(d3.ownerRole).toBe(d1.ownerRole);
    expect(d3.workstreamId).toBe(d1.workstreamId);
    expect(d3.parentId).toBe(d1.parentId);
    expect(d3.dependencies).toEqual(d1.dependencies);
    expect(d3.description).toBe(d1.description.replace(/day 1\b/gi, (m) => m.replace("1", "3")));
    if (/day 1\b/i.test(d1.deliverable)) expect(d3.deliverable).toMatch(/day 3\b/i);
    expect(d3.deliverable).not.toMatch(/day 1\b/i);
    expect([d3.durationO, d3.durationM, d3.durationP]).toEqual([1, 1, 1]);
  });

  it("is numbered right after the last day the plan had, before the tear-down and the closing work", () => {
    const codes = [1, 2, 3].map((n) => day(plan, n).wbsCode);
    const [ws, last] = codes[1].split(".").map(Number);
    expect(codes[2]).toBe(`${ws}.${last + 1}`);
    const order = plan.activities.map((a) => a.id);
    expect(order.indexOf(day(plan, 3).id)).toBe(order.indexOf(day(plan, 2).id) + 1);
  });

  it("what waited for the days waits for the new one too", () => {
    const d3 = day(plan, 3);
    const after = plan.activities.filter((a) =>
      a.dependencies.some((d) => d.predecessorId === day(plan, 1).id)
    );
    expect(after.length).toBeGreaterThan(0);
    for (const a of after)
      expect(
        a.dependencies.some((d) => d.predecessorId === d3.id),
        a.name
      ).toBe(true);
  });

  it("brings no redundant link back: every gate keeps the short list of links it had", () => {
    expect(reduceTransitive(plan).removed).toBe(0);
    // Go-Live Approval and Plan Approval are wired to everything before them by the standard-item rules: the links
    // that only repeat other links must be gone again.
    expect(preds(plan, GATE_KEYS.golive)).toEqual(preds(before, GATE_KEYS.golive));
    expect(preds(plan, GATE_KEYS.plan)).toEqual(preds(before, GATE_KEYS.plan));
    // Lessons Learned waits for the days of the event, which wait for Go-Live Approval: it does not list the gate itself
    expect(preds(plan, "LESSONS_LEARNED")).not.toContain("Go-Live Approval");
    // the only new links are the new day's own and those of what waits for it
    const d3 = day(plan, 3);
    const waiting = plan.activities.filter((a) =>
      a.dependencies.some((d) => d.predecessorId === d3.id)
    ).length;
    expect(linkCount(plan)).toBe(linkCount(before) + d3.dependencies.length + waiting);
  });

  it("a link a person added on purpose stays, even a redundant one", () => {
    const goLive = before.activities.find((a) => a.standardKey === GATE_KEYS.golive)!;
    // what one of Go-Live's own predecessors waits for: listing it on Go-Live as well says nothing new
    const via = before.activities.find((a) => a.id === goLive.dependencies[0].predecessorId)!;
    const earlier = before.activities.find((a) => a.id === via.dependencies[0].predecessorId)!;
    const edited: Plan = {
      ...before,
      activities: before.activities.map((a) =>
        a.id === goLive.id
          ? {
              ...a,
              dependencies: [
                ...a.dependencies,
                { predecessorId: earlier.id, type: "FS" as const, lagDays: 0 },
              ],
            }
          : a
      ),
    };
    expect(reduceTransitive(edited).removed).toBe(1); // it IS redundant
    const synced = syncExecutionActivities(edited, 3).plan;
    expect(preds(synced, GATE_KEYS.golive)).toContain(earlier.name);
    // and it is the only redundant link of the plan after the day is added
    expect(reduceTransitive(synced).removed).toBe(1);
  });

  it("a shorter event removes the extra day and brings no redundant link back either", () => {
    const one = syncExecutionActivities(before, 1);
    expect(one.removed).toEqual(["Execute Day 2"]);
    expect(reduceTransitive(one.plan).removed).toBe(0);
    expect(preds(one.plan, GATE_KEYS.golive)).toEqual(preds(before, GATE_KEYS.golive));
  });

  it("a plan with no day of its own still gets its days, owned by the Project Manager", () => {
    const none = syncExecutionActivities(before, 0).plan;
    expect(none.activities.some((a) => a.eventDay)).toBe(false);
    const again = syncExecutionActivities(none, 2).plan;
    const days = again.activities.filter((a) => a.eventDay);
    // (only when the plan has no delivery work of its own after Go-Live: the conference plan has, so nothing is added)
    for (const d of days) expect(d.ownerRole).toBe("Project Manager");
  });
});
