import type { Plan, PlanActivity } from "./types";

/**
 * Transitive reduction of a plan's finish-to-start links. Pure.
 *
 * Models and templates tend to over-link: "Go-Live Approval waits for A, B and C" although C already waits for A and B.
 * Such a link adds nothing and only clutters the Gantt arrows and the link editor. A link P -> X is REDUNDANT when X
 * also waits for some Q (another finish-to-start link) that itself comes after P through finish-to-start links, with at
 * least as much lag along that path as the link has. Every constraint the redundant link put on X is then already put by
 * the path, so removing it cannot move any date: finishes only grow along such a path, whatever the durations, the
 * contingency in front of a gate, the constraints or the event pins.
 *
 * Only finish-to-start links with a lag of 0 or more are removed or used as a path: start-to-start, finish-to-finish,
 * start-to-finish and leads are left exactly as they are. Links to or from a group count like any other (a group
 * finishes when its last leaf does).
 *
 * Not applied to what a person edits by hand: it runs when a plan is built (AI or template), so a link someone chose
 * on purpose is never taken away.
 */

/** Above this many activities the plan is left alone (the search is quadratic-ish; real plans are far smaller). */
const MAX_ACTIVITIES = 800;

export interface Reduction {
  plan: Plan;
  /** How many links were removed. */
  removed: number;
  /** One line per removed link, for the notes. */
  notes: string[];
}

export interface ReduceOptions {
  /**
   * Which links may be removed (successor id, predecessor id). Left out: any redundant link. Used when a plan a person has
   * edited is re-wired by the system (an event day added by the timeline): only the links the system has just added are
   * candidates, a link the plan already had is never taken away. Every link still counts as a path.
   */
  only?: (successorId: string, predecessorId: string) => boolean;
}

export function reduceTransitive(plan: Plan, opts: ReduceOptions = {}): Reduction {
  if (plan.activities.length > MAX_ACTIVITIES) return { plan, removed: 0, notes: [] };
  const byId = new Map(plan.activities.map((a) => [a.id, a]));
  // Working copy of the links, by successor.
  const deps = new Map<string, { predecessorId: string; type: string; lagDays: number }[]>(
    plan.activities.map((a) => [a.id, a.dependencies.map((d) => ({ ...d }))])
  );
  const fsLags = (x: string) =>
    (deps.get(x) ?? []).filter(
      (d) => d.type === "FS" && d.lagDays >= 0 && byId.has(d.predecessorId)
    );

  // succ[p] = the activities that wait for p through an FS link with lag >= 0.
  const successors = () => {
    const out = new Map<string, { id: string; lag: number }[]>();
    for (const a of plan.activities)
      for (const d of fsLags(a.id)) {
        const list = out.get(d.predecessorId) ?? [];
        list.push({ id: a.id, lag: d.lagDays });
        out.set(d.predecessorId, list);
      }
    return out;
  };

  const notes: string[] = [];
  let removed = 0;
  for (const x of plan.activities) {
    // Re-read the working copy each time: an earlier removal changes what paths exist.
    for (const link of [...fsLags(x.id)]) {
      if (opts.only && !opts.only(x.id, link.predecessorId)) continue;
      const others = fsLags(x.id).filter((d) => d !== link);
      if (others.length === 0) continue;
      // Longest lag along an FS path from link.predecessorId to each reachable activity (never through x itself).
      const succ = successors();
      const best = new Map<string, number>([[link.predecessorId, 0]]);
      const order: string[] = [link.predecessorId];
      for (let i = 0; i < order.length; i++) {
        const at = order[i];
        for (const n of succ.get(at) ?? []) {
          if (n.id === x.id) continue; // a path through x would be a loop; and x's own links are what we test
          const lag = best.get(at)! + n.lag;
          if (!best.has(n.id) || lag > best.get(n.id)!) {
            best.set(n.id, lag);
            // Re-visit: a longer path may improve what follows (the graph is acyclic, so this ends).
            order.push(n.id);
          }
        }
        if (order.length > plan.activities.length * 8) break; // safety net against a malformed (cyclic) plan
      }
      const implied = others.some((q) => {
        const reach = best.get(q.predecessorId);
        return (
          q.predecessorId !== link.predecessorId &&
          reach !== undefined &&
          reach + q.lagDays >= link.lagDays
        );
      });
      if (!implied) continue;
      deps.set(
        x.id,
        deps.get(x.id)!.filter((d) => d !== link)
      );
      removed++;
      const p = byId.get(link.predecessorId)!;
      notes.push(
        `"${x.name}" no longer lists "${p.name}": it already waits for it through another activity.`
      );
    }
  }
  if (removed === 0) return { plan, removed: 0, notes: [] };
  const activities: PlanActivity[] = plan.activities.map((a) => ({
    ...a,
    dependencies: (deps.get(a.id) ?? a.dependencies).map((d) => ({
      predecessorId: d.predecessorId,
      type: d.type as PlanActivity["dependencies"][number]["type"],
      lagDays: d.lagDays,
    })),
  }));
  return { plan: { ...plan, activities }, removed, notes };
}
