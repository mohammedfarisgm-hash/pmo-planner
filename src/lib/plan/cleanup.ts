import { findCycle } from "./graph";
import { renumber } from "./ops";
import { MANAGEMENT_WORKSTREAM_NAME, STANDARD_ITEMS } from "./standard";
import { matchesStandardItem } from "./standard-match";
import type { Plan, PlanActivity } from "./types";

/**
 * "Clean up standard items" for a plan that was built before the matcher learned every wording a model uses (or by hand): it
 * merges duplicate standard items and gates, and removes the separate "Project Management" workstream that
 * `ensureStandardItems` used to add when it found its own copies missing. Pure.
 *
 * The same matcher as for new plans (`matchesStandardItem`, the aliases in standard-match.ts) decides what is a copy of
 * what, so a plan cleaned up here is exactly what building it today would have given.
 *
 *  - The copy that already carries the standard key is kept (else the first); the others are merged into it: whatever waited
 *    for a copy waits for the kept one, and what a copy waited for is added to the kept one (a link that would make a loop is
 *    left out). Then the copy goes.
 *  - If another workstream holds the plan's standard items, the standard items sitting in "Project Management" move there
 *    and the then-empty "Project Management" workstream is removed. A plan whose standard items are all in "Project
 *    Management" (a template) is left as it is.
 */
export interface Cleanup {
  plan: Plan;
  /** One plain line for each copy merged away. */
  merged: string[];
  /** Standard items moved into the workstream that holds the others. */
  moved: string[];
  /** Workstreams removed because nothing was left in them. */
  removedWorkstreams: string[];
  changed: boolean;
}

export function cleanUpStandardItems(input: Plan): Cleanup {
  let activities: PlanActivity[] = input.activities.map((a) => ({
    ...a,
    dependencies: a.dependencies.map((d) => ({ ...d })),
  }));
  const merged: string[] = [];

  for (const item of STANDARD_ITEMS) {
    const group = activities.filter(
      (a) =>
        a.standardKey === item.key ||
        (!a.standardKey && matchesStandardItem(item.key, !!item.isGate, a))
    );
    if (group.length <= 1) continue;
    const keep = group.find((a) => a.standardKey === item.key) ?? group[0];
    const copies = group.filter((a) => a !== keep);
    for (const copy of copies) {
      const keptId = keep.id;
      // What waited for the copy now waits for the kept one.
      activities = activities
        .filter((a) => a.id !== copy.id)
        .map((a) => {
          if (!a.dependencies.some((d) => d.predecessorId === copy.id)) return a;
          const seen = new Set<string>();
          const deps = a.dependencies
            .map((d) => (d.predecessorId === copy.id ? { ...d, predecessorId: keptId } : d))
            .filter((d) => d.predecessorId !== a.id)
            .filter((d) => !seen.has(d.predecessorId) && seen.add(d.predecessorId));
          return { ...a, dependencies: deps };
        });
      // What the copy waited for is added to the kept one, unless that would make a loop.
      const target = activities.find((a) => a.id === keptId)!;
      for (const d of copy.dependencies) {
        if (d.predecessorId === keptId || d.predecessorId === copy.id) continue;
        if (!activities.some((a) => a.id === d.predecessorId)) continue;
        if (target.dependencies.some((x) => x.predecessorId === d.predecessorId)) continue;
        const trial = activities.map((a) =>
          a.id === keptId ? { ...a, dependencies: [...a.dependencies, { ...d }] } : a
        );
        if (findCycle(trial)) continue;
        activities = trial;
      }
      merged.push(`"${copy.name}" was a second copy of "${keep.name}" and was merged into it.`);
    }
    // A copy that carried the key is gone; make sure the one that is left carries it.
    activities = activities.map((a) =>
      a.id === keep.id && !a.standardKey ? { ...a, standardKey: item.key } : a
    );
  }

  // The separate management workstream.
  let workstreams = input.workstreams.map((w) => ({ ...w }));
  const moved: string[] = [];
  const removedWorkstreams: string[] = [];
  const mgmt = workstreams.find(
    (w) => w.name.trim().toLowerCase() === MANAGEMENT_WORKSTREAM_NAME.toLowerCase()
  );
  if (mgmt) {
    const count = new Map<string, number>();
    for (const a of activities)
      if (a.standardKey && a.workstreamId !== mgmt.id)
        count.set(a.workstreamId, (count.get(a.workstreamId) ?? 0) + 1);
    const home = [...count.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    if (home) {
      activities = activities.map((a) => {
        if (a.workstreamId !== mgmt.id) return a;
        moved.push(a.name);
        return { ...a, workstreamId: home };
      });
    }
    if (!activities.some((a) => a.workstreamId === mgmt.id)) {
      workstreams = workstreams.filter((w) => w.id !== mgmt.id);
      removedWorkstreams.push(mgmt.name);
    }
  }

  const changed = merged.length > 0 || moved.length > 0 || removedWorkstreams.length > 0;
  if (!changed) return { plan: input, merged, moved, removedWorkstreams, changed: false };
  return {
    plan: renumber({ workstreams, activities }),
    merged,
    moved,
    removedWorkstreams,
    changed,
  };
}
