import type { GenerateRisksOutput } from "@/lib/ai/schema/risks";
import {
  PROJECT_MANAGER_ROLE,
  newRiskId,
  projectLevelRisks,
  riskScore,
  workstreamRiskDrafts,
  type RiskRowInput,
} from "./model";

export const MIN_RISKS_PER_WORKSTREAM = 2;
export const MAX_RISKS_PER_WORKSTREAM = 4;

export interface MappedRisks {
  rows: RiskRowInput[];
  notes: string[];
}

const clamp = (n: number) => Math.min(5, Math.max(1, Math.round(n)));

/**
 * Turns the model's answer into register rows. Untrusted: a risk for an unknown workstream is dropped,
 * unknown activity keys are dropped, scores are clamped, the model's score (if it had one) is not
 * used, near-duplicate titles within a workstream are merged, at most four risks per workstream are
 * kept (the highest scores), and a workstream left with fewer than two is topped up from the built-in
 * risk templates, so every workstream ends with two to four. No title appears twice in the register: a repeat in
 * another workstream is dropped, and the universal risks (overrun, people availability) are added ONCE at project
 * level when the model did not give them. A top-up risk is owned by the role that owns most of the workstream's work.
 */
export function risksFromAI(
  output: GenerateRisksOutput,
  workstreamKeys: ReadonlyMap<string, string>,
  activityKeys: ReadonlyMap<string, string>,
  workstreams: readonly { id: string; name: string }[],
  ownerRoles: ReadonlyMap<string, string> = new Map()
): MappedRisks {
  const notes: string[] = [];
  const byWs = new Map<string, RiskRowInput[]>();
  let unknownWs = 0;
  for (const r of output.risks) {
    const workstreamId = workstreamKeys.get(r.workstream);
    if (!workstreamId) {
      unknownWs++;
      continue;
    }
    const list = byWs.get(workstreamId) ?? [];
    const key = r.title.trim().toLowerCase();
    if (list.some((x) => x.title.trim().toLowerCase() === key)) continue;
    list.push({
      id: newRiskId(),
      title: r.title.trim(),
      description: r.description.trim(),
      category: r.category,
      cause: r.cause.trim(),
      likelihood: clamp(r.likelihood),
      impact: clamp(r.impact),
      strategy: r.strategy,
      mitigationActions: r.mitigationActions.trim(),
      ownerRole: r.ownerRole.trim() || "Project Manager",
      status: "OPEN",
      trigger: r.trigger.trim(),
      workstreamId,
      activityIds: [
        ...new Set(r.activities.map((k) => activityKeys.get(k)).filter((v): v is string => !!v)),
      ],
    });
    byWs.set(workstreamId, list);
  }
  if (unknownWs)
    notes.push(
      `Ignored ${unknownWs} risk${unknownWs === 1 ? "" : "s"} for workstreams that do not exist.`
    );

  const rows: RiskRowInput[] = [];
  let toppedUp = 0;
  let trimmed = 0;
  let repeated = 0;
  // Titles already in the register: a title appears once in the whole project.
  const used = new Set<string>();
  const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
  for (const w of workstreams) {
    let list = (byWs.get(w.id) ?? []).filter((r) => {
      if (used.has(norm(r.title))) {
        repeated++;
        return false;
      }
      used.add(norm(r.title));
      return true;
    });
    if (list.length > MAX_RISKS_PER_WORKSTREAM) {
      list = [...list]
        .map((r, i) => ({ r, i }))
        .sort(
          (a, b) =>
            riskScore(b.r.likelihood, b.r.impact) - riskScore(a.r.likelihood, a.r.impact) ||
            a.i - b.i
        )
        .slice(0, MAX_RISKS_PER_WORKSTREAM)
        .sort((a, b) => a.i - b.i)
        .map((x) => x.r);
      trimmed++;
    }
    if (list.length < MIN_RISKS_PER_WORKSTREAM) {
      const extra = workstreamRiskDrafts(w, used, MIN_RISKS_PER_WORKSTREAM, list.length);
      while (list.length < MIN_RISKS_PER_WORKSTREAM && extra.length) {
        const d = extra.shift()!;
        list = [
          ...list,
          {
            ...d,
            ownerRole: d.ownerRole ?? ownerRoles.get(w.id) ?? PROJECT_MANAGER_ROLE,
            id: newRiskId(),
            workstreamId: w.id,
            status: "OPEN",
            activityIds: [],
          },
        ];
        toppedUp++;
      }
    }
    rows.push(...list);
  }
  // The universal risks belong to the project, once.
  const projectLevel = projectLevelRisks(used);
  rows.unshift(...projectLevel);
  if (repeated)
    notes.push(
      `Left out ${repeated} risk${repeated === 1 ? "" : "s"} whose title was already in the register.`
    );
  if (trimmed)
    notes.push(
      `Kept the ${MAX_RISKS_PER_WORKSTREAM} highest-scoring risks in ${trimmed} workstream${trimmed === 1 ? "" : "s"}.`
    );
  if (toppedUp)
    notes.push(
      `Added ${toppedUp} standard risk${toppedUp === 1 ? "" : "s"} so every workstream has at least ${MIN_RISKS_PER_WORKSTREAM}.`
    );
  return { rows, notes };
}
