import type { AIActivity, GenerateWbsOutput } from "@/lib/ai/schema/wizard";
import { findCycle } from "./graph";
import { newId, normalizeDurations, renumber } from "./ops";
import { ensureStandardItems } from "./standard";
import type { Plan, PlanActivity, PlanDependency } from "./types";

/**
 * Converts model output (key-addressed) into our plan model, defensively. The
 * model is untrusted input: this repairs what can be repaired and DROPS what
 * can't, and reports every repair so the UI can tell the user.
 */
export interface ConvertReport {
  repairs: string[];
}

function cleanDeps(
  raw: AIActivity["dependsOn"],
  selfKey: string,
  idByKey: Map<string, string>,
  report: ConvertReport,
  name: string
): PlanDependency[] {
  const out: PlanDependency[] = [];
  const seen = new Set<string>();
  for (const d of raw) {
    const id = idByKey.get(d.key);
    if (!id) {
      report.repairs.push(`Dropped a dependency of "${name}" on an unknown activity (${d.key}).`);
      continue;
    }
    if (d.key === selfKey) {
      report.repairs.push(`Dropped a self-dependency on "${name}".`);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ predecessorId: id, type: d.type, lagDays: Math.round(d.lagDays) });
  }
  return out;
}

/** Builds PlanActivity rows for one batch of AI activities in a given workstream. */
function toActivities(
  items: AIActivity[],
  workstreamId: string,
  idByKey: Map<string, string>,
  report: ConvertReport
): PlanActivity[] {
  const keys = new Set<string>();
  const out: PlanActivity[] = [];
  for (const it of items) {
    if (keys.has(it.key)) {
      report.repairs.push(`Ignored a duplicate activity key "${it.key}" ("${it.name}").`);
      continue;
    }
    keys.add(it.key);
    const id = idByKey.get(it.key)!;
    const milestone = it.isMilestone || it.isGate;
    const dur = milestone
      ? { durationO: 0, durationM: 0, durationP: 0 }
      : (() => {
          const m = Math.max(0, it.durationM);
          return normalizeDurations(
            {
              durationO: Math.max(0, it.durationO),
              durationM: m,
              durationP: Math.max(0, it.durationP),
            },
            "durationM"
          );
        })();
    out.push({
      id,
      workstreamId,
      parentId: null, // resolved below
      wbsCode: "",
      name: it.name.trim(),
      description: it.description.trim(),
      deliverable: it.deliverable.trim(),
      processGroup: it.processGroup,
      effortHours: it.effortHours,
      ownerRole: it.ownerRole.trim(),
      isMilestone: milestone,
      isGate: it.isGate,
      standardKey: null,
      dependencies: [],
      ...dur,
    });
  }
  return out;
}

function wire(
  items: AIActivity[],
  built: PlanActivity[],
  idByKey: Map<string, string>,
  parentWorkstream: (key: string) => string | undefined,
  workstreamOf: string,
  report: ConvertReport
) {
  const byId = new Map(built.map((a) => [a.id, a]));
  for (const it of items) {
    const a = byId.get(idByKey.get(it.key)!);
    if (!a || a.name !== it.name.trim()) continue; // duplicate-key casualty
    a.dependencies = cleanDeps(it.dependsOn, it.key, idByKey, report, a.name);
    if (it.parentKey) {
      const pid = idByKey.get(it.parentKey);
      if (!pid || it.parentKey === it.key) {
        report.repairs.push(
          `"${a.name}" named an unknown parent (${it.parentKey}); moved to the top level.`
        );
      } else if (parentWorkstream(it.parentKey) !== workstreamOf) {
        report.repairs.push(
          `"${a.name}" had a parent in another workstream; moved to the top level.`
        );
      } else {
        a.parentId = pid;
      }
    }
  }
  // Break any parent loops (A under B under A) by lifting the offending node to the top.
  for (const a of built) {
    const seen = new Set<string>([a.id]);
    for (let cur = a.parentId; cur; cur = byId.get(cur)?.parentId ?? null) {
      if (seen.has(cur)) {
        report.repairs.push(`Broke a nesting loop at "${a.name}".`);
        a.parentId = null;
        break;
      }
      seen.add(cur);
    }
  }
}

/** Removes the fewest dependency edges needed to make the plan acyclic. */
function breakDependencyCycles(plan: Plan, report: ConvertReport): void {
  const byId = new Map(plan.activities.map((a) => [a.id, a]));
  for (let guard = 0; guard < 5000; guard++) {
    const cycle = findCycle(plan.activities);
    if (!cycle) return;
    // Remove the last edge of the cycle: (cycle[n-2] -> cycle[n-1]) stored on the successor.
    const succ = byId.get(cycle[cycle.length - 2]);
    const predId = cycle[cycle.length - 1];
    // Edge direction: cycle lists predecessor -> successor, so successor is the later element.
    const lateId = cycle[cycle.length - 1];
    const earlyId = cycle[cycle.length - 2];
    const holder = byId.get(lateId);
    if (holder && holder.dependencies.some((d) => d.predecessorId === earlyId)) {
      holder.dependencies = holder.dependencies.filter((d) => d.predecessorId !== earlyId);
      report.repairs.push(
        `Removed a circular dependency: "${byId.get(earlyId)?.name}" -> "${holder.name}".`
      );
    } else if (succ) {
      succ.dependencies = succ.dependencies.filter((d) => d.predecessorId !== predId);
      report.repairs.push(`Removed a circular dependency involving "${succ.name}".`);
    } else {
      return;
    }
  }
}

export function planFromAI(output: GenerateWbsOutput): { plan: Plan; report: ConvertReport } {
  const report: ConvertReport = { repairs: [] };
  const idByKey = new Map<string, string>();
  const wsOfKey = new Map<string, string>();
  const workstreams = output.workstreams.map((w) => ({
    id: newId("new-ws"),
    name: w.name.trim(),
    description: w.description.trim(),
  }));
  // First pass: allocate ids (first occurrence of a key wins).
  output.workstreams.forEach((w, i) => {
    for (const a of w.activities) {
      if (!idByKey.has(a.key)) {
        idByKey.set(a.key, newId());
        wsOfKey.set(a.key, workstreams[i].id);
      }
    }
  });
  const all: PlanActivity[] = [];
  output.workstreams.forEach((w, i) => {
    const built = toActivities(w.activities, workstreams[i].id, idByKey, report);
    wire(w.activities, built, idByKey, (k) => wsOfKey.get(k), workstreams[i].id, report);
    all.push(...built);
  });
  let plan: Plan = renumber({ workstreams, activities: all });
  breakDependencyCycles(plan, report);
  plan = ensureStandardItems(plan);
  return { plan, report };
}

/**
 * Merges section activities (from "regenerate this stream" / "add activities")
 * into an existing plan. `existingKeyToId` maps the keys we showed the model to
 * real activity ids so new work can link to existing work.
 */
export function mergeSectionActivities(
  plan: Plan,
  items: AIActivity[],
  workstreamId: string,
  existingKeyToId: Map<string, string>
): { plan: Plan; report: ConvertReport; addedIds: string[] } {
  const report: ConvertReport = { repairs: [] };
  const idByKey = new Map(existingKeyToId);
  const newKeys = new Set<string>();
  for (const it of items) {
    if (!newKeys.has(it.key)) {
      newKeys.add(it.key);
      idByKey.set(it.key, newId()); // new activities shadow any existing key
    }
  }
  const built = toActivities(items, workstreamId, idByKey, report);
  const wsOf = (k: string) =>
    newKeys.has(k)
      ? workstreamId
      : plan.activities.find((a) => a.id === existingKeyToId.get(k))?.workstreamId;
  wire(items, built, idByKey, wsOf, workstreamId, report);
  // A new activity may never be given a standard key, and parents must be new or in the same workstream (checked in wire()).
  const merged = renumber({ ...plan, activities: [...plan.activities, ...built] });
  breakDependencyCycles(merged, report);
  return { plan: merged, report, addedIds: built.map((b) => b.id) };
}
