import type { Plan } from "@/lib/plan/types";
import { isNewId } from "@/lib/plan/ops";
import { RACI_LETTER, isAccountableRole, setRole, type RaciCell } from "@/lib/raci/model";
import {
  MAX_STAKEHOLDERS,
  roleKey,
  stakeholderRowSchema,
  validateRegister,
  type StakeholderRowInput,
} from "@/lib/stakeholders/model";
import { ChangeOpError, type ChangeOp } from "@/lib/change/ops";

/**
 * The stakeholder, RACI and gate-approver half of a change request. Pure, like `applyChangeOps`, and run
 * after it: the plan it works on already has the request's activity changes applied.
 *
 * Operations run in the order given. After the last one the END STATE is checked, so the order a person
 * built the request in does not matter:
 *  - a stakeholder who is still the approver of a gate cannot be removed: choose another approver in the
 *    same request (SET_GATE_APPROVER);
 *  - a stakeholder who was the ONLY Accountable person on an activity cannot be removed unless the same
 *    request makes someone else Accountable there (SET_RACI). The default RACI is deliberately NOT used to
 *    fill this gap: reassigning accountability is a decision, not a repair.
 * (A missing Responsible person, or the RACI of an activity the request adds, is still completed from the
 * default at approval, as before.)
 */

const SPONSOR = "Project Sponsor";

export interface GovernanceState {
  /** The plan after the request's activity changes. */
  plan: Plan;
  stakeholders: StakeholderRowInput[];
  /** RACI cells of the activities that still exist. */
  cells: RaciCell[];
  /** Gate activity id to its approver. */
  approvers: ReadonlyMap<string, string | null>;
}

export interface GovernanceOptions {
  /** Real id for a stakeholder the request adds (preview keeps the `new-` key). */
  idFor?: (key: string) => string;
  /** The activities the request adds: their keys and the ids they have in `plan`. */
  addedActivities: readonly { key: string; id: string }[];
}

export interface GovernanceResult {
  stakeholders: StakeholderRowInput[];
  cells: RaciCell[];
  approvers: Map<string, string | null>;
  summary: string[];
  added: { key: string; id: string; name: string }[];
  updated: { id: string; name: string }[];
  removed: { id: string; name: string }[];
  /** Cells that differ from before (not counting the loss of a removed stakeholder's cells). */
  raciChanges: number;
  /** True when the set of users linked to a stakeholder named Project Sponsor changed. */
  sponsorChanged: boolean;
}

export const isGovernanceOp = (op: ChangeOp) =>
  op.op === "ADD_STAKEHOLDER" ||
  op.op === "UPDATE_STAKEHOLDER" ||
  op.op === "REMOVE_STAKEHOLDER" ||
  op.op === "SET_RACI" ||
  op.op === "SET_GATE_APPROVER";

export const FIELD_TEXT: Record<string, string> = {
  name: "name",
  roleTitle: "role",
  isExternal: "internal/external",
  power: "power",
  interest: "interest",
  attitude: "attitude",
  concerns: "concerns",
  engagementStrategy: "engagement strategy",
  linkedUserId: "linked user",
  contactEmail: "email",
};

/** The users that count as project sponsor: linked to a stakeholder whose name reads "Project Sponsor". */
export function sponsorUserIds(stakeholders: readonly StakeholderRowInput[]): Set<string> {
  return new Set(
    stakeholders
      .filter((s) => roleKey(s.name) === roleKey(SPONSOR) && s.linkedUserId)
      .map((s) => s.linkedUserId as string)
  );
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((x) => b.has(x));

const cellKey = (c: RaciCell) => `${c.activityId}|${c.stakeholderId}|${c.role}`;

export function applyGovernanceOps(
  ops: readonly ChangeOp[],
  state: GovernanceState,
  opts: GovernanceOptions
): GovernanceResult {
  const idFor = opts.idFor ?? ((k: string) => k);
  const parents = new Set(
    state.plan.activities.map((a) => a.parentId).filter((v): v is string => !!v)
  );
  const actById = new Map(state.plan.activities.map((a) => [a.id, a]));
  const actKey = new Map(opts.addedActivities.map((a) => [a.key, a.id]));
  const label = (id: string) => {
    const a = actById.get(id);
    return a ? `${a.wbsCode} ${a.name}`.trim() : "an activity";
  };

  let sts = state.stakeholders.map((s) => ({ ...s }));
  let cells = [...state.cells];
  const approvers = new Map(state.approvers);
  const stKey = new Map<string, string>();
  const summary: string[] = [];
  const added: GovernanceResult["added"] = [];
  const updated = new Map<string, string>();
  const removed: GovernanceResult["removed"] = [];
  const lostAccountable = new Set<string>();
  const sponsorBefore = sponsorUserIds(sts);
  const nameOf = (id: string) => sts.find((s) => s.id === id)?.name ?? "a stakeholder";

  const stakeholder = (ref: string, n: number): string => {
    const id = isNewId(ref) ? stKey.get(ref) : ref;
    if (!id || !sts.some((s) => s.id === id))
      throw new ChangeOpError(
        `Change ${n}: that stakeholder does not exist${isNewId(ref) ? " (add it earlier in this request)" : " (any more)"}.`
      );
    return id;
  };
  const activity = (ref: string, n: number): string => {
    const id = isNewId(ref) ? actKey.get(ref) : ref;
    if (!id || !actById.has(id))
      throw new ChangeOpError(`Change ${n}: that activity does not exist (any more).`);
    return id;
  };

  ops.forEach((op, i) => {
    const n = i + 1;
    switch (op.op) {
      case "ADD_STAKEHOLDER": {
        const id = idFor(op.id);
        stKey.set(op.id, id);
        const parsed = stakeholderRowSchema.safeParse({
          id,
          name: op.name,
          roleTitle: op.roleTitle,
          isExternal: op.isExternal,
          power: op.power,
          interest: op.interest,
          attitude: op.attitude,
          concerns: op.concerns,
          engagementStrategy: op.engagementStrategy,
          linkedUserId: op.linkedUserId,
          contactEmail: op.contactEmail?.trim() ? op.contactEmail.trim() : null,
        });
        if (!parsed.success)
          throw new ChangeOpError(
            `Change ${n}: ${parsed.error.issues[0]?.message ?? "invalid stakeholder"}.`
          );
        sts.push(parsed.data);
        added.push({ key: op.id, id, name: parsed.data.name });
        summary.push(
          `Add stakeholder "${parsed.data.name}"${parsed.data.linkedUserId ? " (linked to a user)" : ""}`
        );
        break;
      }
      case "UPDATE_STAKEHOLDER": {
        const id = stakeholder(op.stakeholderId, n);
        const cur = sts.find((s) => s.id === id)!;
        const next = { ...cur, ...op.changes };
        if (op.changes.contactEmail !== undefined)
          next.contactEmail = op.changes.contactEmail?.trim()
            ? op.changes.contactEmail.trim()
            : null;
        const parsed = stakeholderRowSchema.safeParse(next);
        if (!parsed.success)
          throw new ChangeOpError(
            `Change ${n}: ${parsed.error.issues[0]?.message ?? "invalid stakeholder"}.`
          );
        sts = sts.map((s) => (s.id === id ? parsed.data : s));
        updated.set(id, parsed.data.name);
        const fields = Object.keys(op.changes).map((k) => FIELD_TEXT[k] ?? k);
        summary.push(`Edit stakeholder "${cur.name}": ${fields.join(", ")}`);
        break;
      }
      case "REMOVE_STAKEHOLDER": {
        const id = stakeholder(op.stakeholderId, n);
        if (isNewId(op.stakeholderId))
          throw new ChangeOpError(
            `Change ${n}: only stakeholders that are already in the register can be removed.`
          );
        for (const c of cells)
          if (c.stakeholderId === id && isAccountableRole(c.role))
            lostAccountable.add(c.activityId);
        removed.push({ id, name: nameOf(id) });
        summary.push(`Remove stakeholder "${nameOf(id)}"`);
        sts = sts.filter((s) => s.id !== id);
        cells = cells.filter((c) => c.stakeholderId !== id);
        updated.delete(id);
        break;
      }
      case "SET_RACI": {
        const act = activity(op.activityId, n);
        if (parents.has(act))
          throw new ChangeOpError(
            `Change ${n}: ${label(act)} is a group. The RACI is kept on the activities and gates inside it.`
          );
        const sid = stakeholder(op.stakeholderId, n);
        cells = setRole(cells, act, sid, op.role);
        summary.push(
          op.role
            ? `RACI: ${nameOf(sid)} is ${RACI_LETTER[op.role]} on ${label(act)}`
            : `RACI: ${nameOf(sid)} no longer has a role on ${label(act)}`
        );
        break;
      }
      case "SET_GATE_APPROVER": {
        const act = activity(op.activityId, n);
        if (!actById.get(act)!.isGate)
          throw new ChangeOpError(`Change ${n}: ${label(act)} is not an approval gate.`);
        const sid = stakeholder(op.stakeholderId, n);
        approvers.set(act, sid);
        summary.push(`Gate ${label(act)} is now approved by ${nameOf(sid)}`);
        break;
      }
      default:
        break;
    }
  });

  // The end state: nothing may be left pointing at someone who was removed.
  const gone = new Set(removed.map((r) => r.id));
  const goneName = new Map(removed.map((r) => [r.id, r.name]));
  const gateProblems: string[] = [];
  for (const [actId, sid] of approvers)
    if (sid && gone.has(sid) && actById.has(actId))
      gateProblems.push(`"${goneName.get(sid)}" approves the gate ${label(actId)}`);
  const accountableProblems: string[] = [];
  for (const actId of lostAccountable)
    if (
      actById.has(actId) &&
      !parents.has(actId) &&
      !cells.some((c) => c.activityId === actId && isAccountableRole(c.role))
    )
      accountableProblems.push(label(actId));
  const few = (list: string[]) =>
    list.length > 5
      ? `${list.slice(0, 5).join("; ")} and ${list.length - 5} more`
      : list.join("; ");
  const problems: string[] = [];
  if (gateProblems.length)
    problems.push(
      `${few(gateProblems)}: choose another approver for ${gateProblems.length === 1 ? "it" : "each"} in this request before removing them.`
    );
  if (accountableProblems.length)
    problems.push(
      `${accountableProblems.length} activit${accountableProblems.length === 1 ? "y" : "ies"} would have no Accountable person because their only Accountable person is being removed (${few(accountableProblems)}). Make someone else Accountable for ${accountableProblems.length === 1 ? "it" : "each"} in this request.`
    );
  if (problems.length) throw new ChangeOpError(problems.join(" "));

  if (sts.length > MAX_STAKEHOLDERS)
    throw new ChangeOpError(`A project can have at most ${MAX_STAKEHOLDERS} stakeholders.`);
  const registerIssues = validateRegister(sts);
  if (registerIssues.length) throw new ChangeOpError(registerIssues.join(" "));

  const before = new Set(state.cells.filter((c) => !gone.has(c.stakeholderId)).map(cellKey));
  const after = new Set(cells.map(cellKey));
  const raciChanges =
    [...after].filter((k) => !before.has(k)).length +
    [...before].filter((k) => !after.has(k)).length;
  const sponsorChanged = !sameSet(sponsorBefore, sponsorUserIds(sts));
  if (sponsorChanged)
    summary.push(
      "This changes who counts as the project sponsor, and so who can approve change requests."
    );

  return {
    stakeholders: sts,
    cells,
    approvers,
    summary,
    added,
    updated: [...updated].map(([id, name]) => ({ id, name })),
    removed,
    raciChanges,
    sponsorChanged,
  };
}
