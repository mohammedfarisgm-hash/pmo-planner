import type { GenerateCommPlanOutput } from "@/lib/ai/schema/comms";
import {
  MEETING_FREQUENCIES,
  PROJECT_TEAM_ITEM,
  isProjectManagerName,
  newCommId,
  templateCommFor,
  type CommRowInput,
  type CommStakeholder,
} from "./model";

export interface MappedComms {
  rows: CommRowInput[];
  notes: string[];
}

/**
 * Turns the model's answer into plan rows. Untrusted: an unknown stakeholder key makes the item a
 * plain group item (no stakeholder link), an item for a known stakeholder takes the register's name for
 * its audience (never the model's wording), a "recurring meeting" with a frequency that cannot repeat is
 * quietly not a meeting, and exact repeats are dropped. Every stakeholder must end up with at least one
 * item (the plan is generated from the stakeholder list), so anyone the answer left out is added from
 * the quadrant template, and the project team always has its weekly meeting.
 */
export function commsFromAI(
  output: GenerateCommPlanOutput,
  stakeholderKeys: ReadonlyMap<string, string>,
  stakeholders: readonly CommStakeholder[]
): MappedComms {
  const notes: string[] = [];
  const rows: CommRowInput[] = [];
  const seen = new Set<string>();
  let unknown = 0;
  let leftOut = 0;
  for (const i of output.items) {
    const stakeholderId = i.stakeholder ? (stakeholderKeys.get(i.stakeholder) ?? null) : null;
    // The Project Manager is not an audience of their own plan.
    if (
      isProjectManagerName(i.audience) ||
      stakeholders.some((s) => s.id === stakeholderId && isProjectManagerName(s.name))
    ) {
      leftOut++;
      continue;
    }
    if (i.stakeholder && !stakeholderId) unknown++;
    const key = `${stakeholderId ?? i.audience.toLowerCase()}|${i.format.toLowerCase()}|${i.frequency}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // An item for a stakeholder is named as the register names them. The model's own wording for the audience is kept
    // only for a group that is not in the register (it once wrote "Stakeholder 1" for the Project Sponsor, and the
    // meeting strip and every export repeated it).
    const linked = stakeholderId ? stakeholders.find((s) => s.id === stakeholderId) : undefined;
    rows.push({
      id: newCommId(),
      stakeholderId,
      audienceLabel: linked?.name ?? i.audience.trim(),
      informationNeeded: i.information.trim(),
      format: i.format.trim(),
      frequency: i.frequency,
      channel: i.channel.trim(),
      ownerRole: i.ownerRole.trim() || "Project Manager",
      isRecurringMeeting:
        i.recurringMeeting && (MEETING_FREQUENCIES as readonly string[]).includes(i.frequency),
    });
  }
  if (unknown)
    notes.push(
      `${unknown} item${unknown === 1 ? " referred" : "s referred"} to a stakeholder that does not exist and ${unknown === 1 ? "was" : "were"} kept as a group.`
    );

  const covered = new Set(rows.map((r) => r.stakeholderId).filter((v): v is string => !!v));
  if (leftOut) notes.push("Left out the Project Manager: the plan is theirs, not an audience.");
  const missing = stakeholders.filter((s) => !covered.has(s.id) && !isProjectManagerName(s.name));
  for (const s of missing) rows.push(templateCommFor(s));
  if (missing.length)
    notes.push(
      `Added a standard item for ${missing.length} stakeholder${missing.length === 1 ? "" : "s"} the answer left out.`
    );

  if (!rows.some((r) => r.stakeholderId === null && /team/i.test(r.audienceLabel))) {
    rows.push({ ...PROJECT_TEAM_ITEM, id: newCommId() });
    notes.push("Added the weekly project team meeting.");
  }
  return { rows, notes };
}
