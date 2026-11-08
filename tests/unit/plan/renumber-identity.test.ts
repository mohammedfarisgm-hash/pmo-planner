import { describe, expect, it } from "vitest";
import { renumber, updateActivity } from "@/lib/plan/ops";
import { ensureStandardItems } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";

// The WBS editor memoises its rows by the identity of each activity: with 1,000 rows, an edit to one row must not hand every
// other row a new object (that made each keystroke re-render the whole list).
describe("renumber keeps an activity that did not change", () => {
  const plan = renumber(ensureStandardItems(templatePlan("IT_IMPLEMENTATION")));

  it("returns the same objects when nothing moved", () => {
    const again = renumber(plan);
    expect(again.activities.every((a, i) => a === plan.activities[i])).toBe(true);
  });

  it("an edit to one activity leaves every other activity the same object", () => {
    const target = plan.activities[3];
    const next = updateActivity(plan, target.id, { name: "Renamed" });
    const changed = next.activities.filter((a, i) => a !== plan.activities[i]);
    expect(changed.map((a) => a.id)).toEqual([target.id]);
  });

  it("an activity whose code changes IS a new object, with the new code", () => {
    const [first, second, ...rest] = plan.activities;
    const swapped = renumber({ ...plan, activities: [second, first, ...rest] });
    expect(swapped.activities.find((a) => a.id === first.id)?.wbsCode).not.toBe(first.wbsCode);
  });
});
