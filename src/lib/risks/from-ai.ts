import type { GenerateRisksOutput } from "@/lib/ai/schema/risks";
import { newRiskId, riskScore, templateRisks, type RiskRowInput } from "./model";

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
 * risk templates, so every workstream ends with two to four.
 */
export function risksFromAI(
  output: GenerateRisksOutput,
  workstreamKeys: ReadonlyMap<string, string>,
  activityKeys: ReadonlyMap<string, string>,
  workstreams: readonly { id: string; name: string }[]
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
  for (const w of workstreams) {
    let list = byWs.get(w.id) ?? [];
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
      const have = new Set(list.map((r) => r.title.trim().toLowerCase()));
      const extra = templateRisks([w]).filter((t) => !have.has(t.title.trim().toLowerCase()));
      while (list.length < MIN_RISKS_PER_WORKSTREAM && extra.length) {
        list = [...list, extra.shift()!];
        toppedUp++;
      }
    }
    rows.push(...list);
  }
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
