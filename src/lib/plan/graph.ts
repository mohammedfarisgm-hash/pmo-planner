import type { PlanActivity } from "./types";

/**
 * Dependency-graph helpers. Pure and shared by the WBS editor (to block bad
 * links immediately) and, in Phase 5, the scheduler (to reject cycles before
 * scheduling). Edges run predecessor -> successor.
 */

export class CycleError extends Error {
  constructor(
    /** Activity ids in cycle order; the first id is repeated at the end. */
    public readonly cycle: string[],
    message: string
  ) {
    super(message);
    this.name = "CycleError";
  }
}

type EdgeSource = Pick<PlanActivity, "id" | "dependencies">;

function adjacency(activities: EdgeSource[]): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const a of activities) adj.set(a.id, adj.get(a.id) ?? []);
  for (const a of activities) {
    for (const d of a.dependencies) {
      if (!adj.has(d.predecessorId)) adj.set(d.predecessorId, []);
      adj.get(d.predecessorId)!.push(a.id);
    }
  }
  return adj;
}

/**
 * Finds a dependency cycle, if any (iterative DFS, safe for large plans).
 * Returns the ids along the cycle with the start repeated at the end, or null.
 */
export function findCycle(activities: EdgeSource[]): string[] | null {
  const adj = adjacency(activities);
  const WHITE = 0;
  const GREY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  for (const id of adj.keys()) color.set(id, WHITE);

  for (const start of adj.keys()) {
    if (color.get(start) !== WHITE) continue;
    const stack: { id: string; next: number }[] = [{ id: start, next: 0 }];
    const path: string[] = [start];
    color.set(start, GREY);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const edges = adj.get(top.id) ?? [];
      if (top.next < edges.length) {
        const to = edges[top.next++];
        const c = color.get(to) ?? WHITE;
        if (c === GREY) {
          const at = path.indexOf(to);
          return [...path.slice(at), to];
        }
        if (c === WHITE) {
          color.set(to, GREY);
          stack.push({ id: to, next: 0 });
          path.push(to);
        }
      } else {
        color.set(top.id, BLACK);
        stack.pop();
        path.pop();
      }
    }
  }
  return null;
}

/** Throws CycleError naming the activities (by WBS code and name) in the cycle. */
export function assertAcyclic(
  activities: (EdgeSource & Pick<PlanActivity, "wbsCode" | "name">)[]
): void {
  const cycle = findCycle(activities);
  if (!cycle) return;
  const byId = new Map(activities.map((a) => [a.id, a]));
  const label = (id: string) => {
    const a = byId.get(id);
    return a ? `${a.wbsCode} ${a.name}` : id;
  };
  throw new CycleError(cycle, `Circular dependency: ${cycle.map(label).join(" -> ")}`);
}

/** Would adding predecessor -> successor create a cycle? (Self-links count.) */
export function wouldCreateCycle(
  activities: EdgeSource[],
  predecessorId: string,
  successorId: string
): boolean {
  if (predecessorId === successorId) return true;
  // A cycle appears iff successor can already reach predecessor.
  const adj = adjacency(activities);
  const seen = new Set<string>([successorId]);
  const queue = [successorId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (next === predecessorId) return true;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}
