import type { GenerateRaciOutput } from "@/lib/ai/schema/raci";
import type { RaciCell, RaciRole } from "./model";

export interface MappedRaci {
  cells: RaciCell[];
  /** Plain-language notes about anything ignored. */
  notes: string[];
}

/**
 * Turns the model's answer into RACI cells. The answer is untrusted: it may name activities or
 * stakeholders that do not exist, repeat a stakeholder, or cover an activity twice. Unknown keys
 * are dropped, a stakeholder keeps only their strongest role on an activity (Accountable, then
 * Responsible, then Consulted, then Informed), and the first row for an activity wins.
 * `completeRaci` then repairs whatever is still missing, so the final matrix obeys the rules.
 */
export function raciFromAI(
  output: GenerateRaciOutput,
  activityKeys: ReadonlyMap<string, string>,
  stakeholderKeys: ReadonlyMap<string, string>
): MappedRaci {
  const cells: RaciCell[] = [];
  const seenActivities = new Set<string>();
  let unknownActivities = 0;
  let unknownStakeholders = 0;
  let repeated = 0;

  for (const row of output.rows) {
    const activityId = activityKeys.get(row.activity);
    if (!activityId) {
      unknownActivities++;
      continue;
    }
    if (seenActivities.has(activityId)) {
      repeated++;
      continue;
    }
    seenActivities.add(activityId);
    const used = new Set<string>();
    const add = (key: string, role: RaciRole) => {
      const stakeholderId = stakeholderKeys.get(key);
      if (!stakeholderId) {
        unknownStakeholders++;
        return;
      }
      if (used.has(stakeholderId)) return; // one role per person per activity: the strongest came first
      used.add(stakeholderId);
      cells.push({ activityId, stakeholderId, role });
    };
    add(row.accountable, "ACCOUNTABLE");
    for (const k of row.responsible) add(k, "RESPONSIBLE");
    for (const k of row.consulted) add(k, "CONSULTED");
    for (const k of row.informed) add(k, "INFORMED");
  }

  const notes: string[] = [];
  if (unknownActivities)
    notes.push(
      `Ignored ${unknownActivities} row${unknownActivities === 1 ? "" : "s"} for activities that do not exist.`
    );
  if (unknownStakeholders)
    notes.push(
      `Ignored ${unknownStakeholders} reference${unknownStakeholders === 1 ? "" : "s"} to stakeholders that do not exist.`
    );
  if (repeated)
    notes.push(
      `Ignored ${repeated} repeated row${repeated === 1 ? "" : "s"} for the same activity.`
    );
  return { cells, notes };
}
