import type { LinkType, SchedActivity } from "@/lib/scheduler";

/** Compact activity builder for scheduler tests: `a("B", 3, [dep("A")])`. */
export const dep = (predecessorId: string, type: LinkType = "FS", lagDays = 0) => ({
  predecessorId,
  type,
  lagDays,
});

export function a(
  id: string,
  days: number,
  dependencies: SchedActivity["dependencies"] = [],
  over: Partial<SchedActivity> = {}
): SchedActivity {
  return {
    id,
    parentId: null,
    name: `Activity ${id}`,
    wbsCode: id,
    workstreamId: "w1",
    durationO: days,
    durationM: days,
    durationP: days,
    isMilestone: false,
    isGate: false,
    dependencies,
    ...over,
  };
}

export const ms = (
  id: string,
  dependencies: SchedActivity["dependencies"] = [],
  over: Partial<SchedActivity> = {}
) => a(id, 0, dependencies, { isMilestone: true, ...over });

export const gate = (
  id: string,
  dependencies: SchedActivity["dependencies"] = [],
  over: Partial<SchedActivity> = {}
) => a(id, 0, dependencies, { isGate: true, isMilestone: true, ...over });

/** A tiny seeded random generator (mulberry32) so "random" tests are reproducible. */
export function rng(seed: number) {
  let t = seed >>> 0;
  const next = () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  };
}
