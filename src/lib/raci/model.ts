import { z } from "zod";
import { roleKey } from "@/lib/stakeholders/model";
import { findRegisterRole } from "@/lib/stakeholders/roles";

/**
 * RACI matrix: activities down the side, stakeholders across the top. Pure and shared by the
 * editor, the server and the AI mapping. Rules from the spec: EXACTLY ONE Accountable and AT
 * LEAST ONE Responsible per activity, with violations flagged.
 *
 * A stakeholder holds ONE role per activity (the database enforces it). A person who both does the work and answers
 * for it holds the combined role ACCOUNTABLE_RESPONSIBLE ("A/R"), which counts as the one Accountable AND as a
 * Responsible person. Two different people on an activity are plain ACCOUNTABLE and RESPONSIBLE.
 */

export const RACI_ROLES = [
  "RESPONSIBLE",
  "ACCOUNTABLE",
  "ACCOUNTABLE_RESPONSIBLE",
  "CONSULTED",
  "INFORMED",
] as const;
export type RaciRole = (typeof RACI_ROLES)[number];

export const RACI_LETTER: Record<RaciRole, "R" | "A" | "A/R" | "C" | "I"> = {
  RESPONSIBLE: "R",
  ACCOUNTABLE: "A",
  ACCOUNTABLE_RESPONSIBLE: "A/R",
  CONSULTED: "C",
  INFORMED: "I",
};

export const RACI_LABEL: Record<RaciRole, string> = {
  RESPONSIBLE: "Responsible",
  ACCOUNTABLE: "Accountable",
  ACCOUNTABLE_RESPONSIBLE: "Accountable and Responsible",
  CONSULTED: "Consulted",
  INFORMED: "Informed",
};

/** The role counts as THE Accountable person of the activity (A, or A/R). */
export const isAccountableRole = (r: RaciRole | null | undefined): boolean =>
  r === "ACCOUNTABLE" || r === "ACCOUNTABLE_RESPONSIBLE";
/** The role counts as a Responsible person (R, or A/R). */
export const isResponsibleRole = (r: RaciRole | null | undefined): boolean =>
  r === "RESPONSIBLE" || r === "ACCOUNTABLE_RESPONSIBLE";

const CYCLE: (RaciRole | null)[] = [
  null,
  "RESPONSIBLE",
  "ACCOUNTABLE",
  "ACCOUNTABLE_RESPONSIBLE",
  "CONSULTED",
  "INFORMED",
];

/** Click-to-cycle: empty, R, A, A/R, C, I, then back to empty. */
export function nextRole(current: RaciRole | null): RaciRole | null {
  return CYCLE[(CYCLE.indexOf(current) + 1) % CYCLE.length];
}

export const MAX_RACI_CELLS = 5000;

export const raciCellSchema = z.object({
  activityId: z.string().min(1).max(100),
  stakeholderId: z.string().min(1).max(100),
  role: z.enum(RACI_ROLES),
});
export type RaciCell = z.infer<typeof raciCellSchema>;

export const raciListSchema = z.array(raciCellSchema).max(MAX_RACI_CELLS);

export type RaciViolationKind =
  "NO_ACCOUNTABLE" | "MULTIPLE_ACCOUNTABLE" | "NO_RESPONSIBLE" | "APPROVER_NOT_ACCOUNTABLE";

export interface RaciViolation {
  activityId: string;
  kind: RaciViolationKind;
  message: string;
}

export interface RaciActivity {
  id: string;
  wbsCode: string;
  name: string;
  /** An approval gate, and the stakeholder chosen to approve it: that person must be its Accountable one. */
  isGate?: boolean;
  approverStakeholderId?: string | null;
}

/** Cells for one activity, one per stakeholder: later duplicates are ignored. */
export function dedupeCells(cells: readonly RaciCell[]): RaciCell[] {
  const seen = new Set<string>();
  const out: RaciCell[] = [];
  for (const c of cells) {
    const k = `${c.activityId}|${c.stakeholderId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

/**
 * Problems with the matrix. Only the given activities are checked: callers pass the real work
 * (leaf activities and gates), not summary rows, which only roll up their children.
 */
export function validateRaci(
  activities: readonly RaciActivity[],
  cells: readonly RaciCell[]
): RaciViolation[] {
  const byActivity = new Map<string, RaciCell[]>();
  for (const c of cells) byActivity.set(c.activityId, [...(byActivity.get(c.activityId) ?? []), c]);
  const out: RaciViolation[] = [];
  for (const a of activities) {
    const mine = byActivity.get(a.id) ?? [];
    const accountable = mine.filter((c) => isAccountableRole(c.role)).length;
    const responsible = mine.filter((c) => isResponsibleRole(c.role)).length;
    const label = `${a.wbsCode} ${a.name}`.trim();
    if (accountable === 0)
      out.push({
        activityId: a.id,
        kind: "NO_ACCOUNTABLE",
        message: `${label}: needs one Accountable person.`,
      });
    else if (accountable > 1)
      out.push({
        activityId: a.id,
        kind: "MULTIPLE_ACCOUNTABLE",
        message: `${label}: has ${accountable} Accountable people; exactly one is allowed.`,
      });
    if (responsible === 0)
      out.push({
        activityId: a.id,
        kind: "NO_RESPONSIBLE",
        message: `${label}: needs at least one Responsible person.`,
      });
    // A gate's approver is its Accountable person: the matrix and the gate must not name two different people.
    if (a.isGate && a.approverStakeholderId && accountable === 1) {
      const who = mine.find((c) => isAccountableRole(c.role))!.stakeholderId;
      if (who !== a.approverStakeholderId)
        out.push({
          activityId: a.id,
          kind: "APPROVER_NOT_ACCOUNTABLE",
          message: `${label}: the gate's approver must be its Accountable person (the RACI names someone else).`,
        });
    }
  }
  return out;
}

/**
 * A gate's approver is its Accountable person. For every gate that has an approver AND already has RACI cells, makes that
 * true: whoever else was Accountable steps down (Accountable becomes Consulted; "A/R" becomes Responsible), the approver
 * becomes Accountable, and if that leaves nobody Responsible the Project Manager (else the activity's owner, else the first
 * other stakeholder) prepares the gate. Gates with no approver, or with no cells yet, are left alone. Pure.
 */
export function alignGateAccountable(
  items: readonly RaciWorkItem[],
  stakeholders: readonly RaciStakeholder[],
  cells: readonly RaciCell[]
): { cells: RaciCell[]; repairs: string[] } {
  let next = [...cells];
  const repairs: string[] = [];
  const known = new Set(stakeholders.map((s) => s.id));
  for (const item of items) {
    const approver = item.approverStakeholderId;
    if (!item.isGate || !approver || !known.has(approver)) continue;
    const mine = next.filter((c) => c.activityId === item.id);
    if (mine.length === 0) continue;
    const accountable = mine.filter((c) => isAccountableRole(c.role));
    if (accountable.length === 1 && accountable[0].stakeholderId === approver) continue;
    const own = mine.find((c) => c.stakeholderId === approver)?.role ?? null;
    const rest: RaciCell[] = mine
      .filter((c) => c.stakeholderId !== approver)
      .map((c) =>
        c.role === "ACCOUNTABLE"
          ? { ...c, role: "CONSULTED" as const }
          : c.role === "ACCOUNTABLE_RESPONSIBLE"
            ? { ...c, role: "RESPONSIBLE" as const }
            : c
      );
    let mineNow: RaciCell[] = [
      ...rest,
      {
        activityId: item.id,
        stakeholderId: approver,
        role: own === "ACCOUNTABLE_RESPONSIBLE" ? "ACCOUNTABLE_RESPONSIBLE" : "ACCOUNTABLE",
      },
    ];
    if (!mineNow.some((c) => isResponsibleRole(c.role))) {
      const owner = item.ownerRole.trim() ? pick(stakeholders, item.ownerRole) : undefined;
      const prepares = [pick(stakeholders, PROJECT_MANAGER_NAME), owner, ...stakeholders].find(
        (s) => s && s.id !== approver
      );
      mineNow = prepares
        ? [
            ...mineNow.filter((c) => c.stakeholderId !== prepares.id),
            { activityId: item.id, stakeholderId: prepares.id, role: "RESPONSIBLE" },
          ]
        : mineNow.map((c) =>
            c.stakeholderId === approver ? { ...c, role: "ACCOUNTABLE_RESPONSIBLE" as const } : c
          );
    }
    next = [...next.filter((c) => c.activityId !== item.id), ...mineNow];
    repairs.push(
      `${`${item.wbsCode} ${item.name}`.trim()}: the gate's approver is its Accountable person.`
    );
  }
  return { cells: next, repairs };
}

/** The role a stakeholder has on an activity, or null. */
export function roleOf(
  cells: readonly RaciCell[],
  activityId: string,
  stakeholderId: string
): RaciRole | null {
  return (
    cells.find((c) => c.activityId === activityId && c.stakeholderId === stakeholderId)?.role ??
    null
  );
}

/** Sets (or, with null, clears) one cell. Setting Accountable moves it: there can only be one. */
export function setRole(
  cells: readonly RaciCell[],
  activityId: string,
  stakeholderId: string,
  role: RaciRole | null
): RaciCell[] {
  let next = cells.filter(
    (c) => !(c.activityId === activityId && c.stakeholderId === stakeholderId)
  );
  if (isAccountableRole(role))
    // The previous Accountable person becomes Responsible rather than silently losing their part.
    next = next.map((c) =>
      c.activityId === activityId && isAccountableRole(c.role)
        ? { ...c, role: "RESPONSIBLE" as const }
        : c
    );
  if (role) next.push({ activityId, stakeholderId, role });
  return next;
}

// ---------------------------------------------------------------------------------------------
// Deterministic default RACI (the no-AI fallback, and the repair step after the AI)
// ---------------------------------------------------------------------------------------------

export interface RaciStakeholder {
  id: string;
  name: string;
  /** Power/interest quadrant, derived with the org threshold. */
  quadrant: "MANAGE_CLOSELY" | "KEEP_SATISFIED" | "KEEP_INFORMED" | "MONITOR";
}

export interface RaciWorkItem extends RaciActivity {
  ownerRole: string;
  isGate: boolean;
  standardKey: string | null;
  /** Gate approver chosen in the schedule step, if any. */
  approverStakeholderId: string | null;
  /** "Execute Day N": this activity is a day of the event. */
  eventDay?: number | null;
}

/**
 * The Project Manager's own documents: the PM is both Accountable and Responsible (A/R), the Sponsor (or, without one,
 * the Steering Committee) is Consulted. Gates keep their approver as Accountable.
 */
const PM_DOCUMENT_KEYS: readonly string[] = [
  "STAKEHOLDER_REGISTER",
  "SCOPE_STATEMENT",
  "WBS",
  "BASELINES",
  "RISK_REGISTER",
  "COMM_PLAN",
  "LESSONS_LEARNED",
];
export const isPmDocument = (item: Pick<RaciWorkItem, "isGate" | "standardKey">) =>
  !item.isGate && !!item.standardKey && PM_DOCUMENT_KEYS.includes(item.standardKey);

export const PROJECT_MANAGER_NAME = "Project Manager";
const SPONSOR_NAME = "Project Sponsor";

/** The stakeholder that is this role: the exact name, or the same function under another name (Marketing Lead = Marketing & Communications). */
function pick(list: readonly RaciStakeholder[], name: string) {
  return findRegisterRole(name, list);
}

/** Gates and the charter are approvals the Sponsor stands behind: the only places the Sponsor is Accountable by default. */
export const isApprovalLevel = (item: Pick<RaciWorkItem, "isGate" | "standardKey">) =>
  item.isGate || item.standardKey === "PROJECT_CHARTER";

/** Everyone but the Project Manager and the Sponsor, the people who can be Accountable for ordinary work. */
function others(list: readonly RaciStakeholder[]) {
  return list.filter(
    (s) =>
      roleKey(s.name) !== roleKey(PROJECT_MANAGER_NAME) && roleKey(s.name) !== roleKey(SPONSOR_NAME)
  );
}

/**
 * Who is Accountable for ordinary work (not a gate, not the charter), best first: the Project Manager, then others in
 * who is to be managed closely in the register, and the Sponsor only when nobody else is left. The Sponsor stands behind the
 * gates and the charter, not behind the day-to-day activities.
 */
export function accountableCandidates(stakeholders: readonly RaciStakeholder[]): RaciStakeholder[] {
  const pm = pick(stakeholders, PROJECT_MANAGER_NAME);
  const sponsor = pick(stakeholders, SPONSOR_NAME);
  const rest = others(stakeholders);
  return [
    ...(pm ? [pm] : []),
    // Senior people in the register (a steering committee, a director), not whoever happens to be listed.
    ...rest.filter((s) => s.quadrant === "MANAGE_CLOSELY"),
    ...(sponsor ? [sponsor] : []),
  ];
}

/** At most this many Consulted/Informed cells added for the subject of an activity. */
const MAX_TOPIC_CELLS = 3;

/** Which function is consulted or informed about work on a subject, by the activity's name. */
export const TOPIC_INTEREST: { who: string; role: RaciRole; test: RegExp }[] = [
  {
    who: "Legal & Compliance",
    role: "CONSULTED",
    test: /contract|legal|compliance|regulat|permit|licen[cs]e|terms|insurance|signature/i,
  },
  {
    who: "CFO / Finance",
    role: "CONSULTED",
    test: /budget|payment|spend|invoice|\bcosts?\b|sponsorship|financ|settle|accounts|pricing/i,
  },
  {
    who: "Facilities",
    role: "CONSULTED",
    test: /venue|\bsite\b|set-up|setup|rehears|fit-out|premises|tear-down/i,
  },
  {
    who: "External Vendors / Suppliers",
    role: "CONSULTED",
    test: /supplier|vendor|catering|equipment|\bAV\b|contractor/i,
  },
  {
    who: "IT / Security",
    role: "CONSULTED",
    test: /system|platform|technical|\bAV\b|security|integration|\bdata\b|ticketing/i,
  },
  { who: "Procurement", role: "CONSULTED", test: /contract|supplier|vendor|tender|\bbook\b/i },
  {
    who: "Marketing & Communications",
    role: "INFORMED",
    test: /registration|promotion|messag|agenda|attendee|speaker|survey/i,
  },
];

/**
 * Who is Responsible, Accountable, Consulted and Informed by default.
 *  - Responsible: the stakeholder named like the activity's owner role, else the Project Manager.
 *  - Accountable: the Project Manager, or the Sponsor when the PM is the one doing the work. For a
 *    gate it is the chosen approver (else the Sponsor, else the first stakeholder who is not the
 *    Responsible one) and the PM prepares it.
 *  - Consulted: for gates and PMBOK artifacts, up to two "manage closely" stakeholders.
 *  - Informed: for gates, up to three "keep informed" stakeholders.
 * The result is valid whenever there are at least two stakeholders.
 */
export function defaultRaciFor(
  items: readonly RaciWorkItem[],
  stakeholders: readonly RaciStakeholder[]
): RaciCell[] {
  const pm = pick(stakeholders, PROJECT_MANAGER_NAME);
  const sponsor = pick(stakeholders, SPONSOR_NAME);
  const out: RaciCell[] = [];
  for (const item of items) {
    const used = new Set<string>();
    const add = (stakeholderId: string | undefined | null, role: RaciRole) => {
      if (!stakeholderId || used.has(stakeholderId)) return false;
      used.add(stakeholderId);
      out.push({ activityId: item.id, stakeholderId, role });
      return true;
    };
    // The functions the work touches are consulted or informed: Legal on contracts, Finance on budget and payments,
    // Facilities on the venue, vendors on supplier work.
    const addTopics = () => {
      let extra = 0;
      for (const rule of TOPIC_INTEREST) {
        if (extra >= MAX_TOPIC_CELLS) break;
        if (!rule.test.test(item.name)) continue;
        const who = pick(stakeholders, rule.who);
        if (who && add(who.id, rule.role)) extra++;
      }
    };

    // The Project Manager's documents: A/R for the PM, the Sponsor (or Steering Committee) Consulted.
    if (pm && isPmDocument(item)) {
      add(pm.id, "ACCOUNTABLE_RESPONSIBLE");
      add((sponsor ?? pick(stakeholders, "Steering Committee"))?.id, "CONSULTED");
      addTopics();
      continue;
    }

    const owner = item.ownerRole.trim() ? pick(stakeholders, item.ownerRole) : undefined;

    // A day of the event: logistics does it, the PM answers for it, and everyone it touches is consulted or informed.
    if (item.eventDay && !item.isGate) {
      const r = pick(stakeholders, "Logistics Lead") ?? owner ?? pm ?? stakeholders[0];
      add(r?.id, "RESPONSIBLE");
      const a = [...accountableCandidates(stakeholders), ...stakeholders].find(
        (s) => s && s.id !== r?.id
      );
      add(a?.id, "ACCOUNTABLE");
      // The activity's own owner (the Programme Lead) stays Responsible next to logistics (no-op if already placed).
      add(owner?.id, "RESPONSIBLE");
      add(pick(stakeholders, "Facilities")?.id, "CONSULTED");
      add(pick(stakeholders, "External Vendors / Suppliers")?.id, "CONSULTED");
      add(sponsor?.id, "INFORMED");
      add(pick(stakeholders, "Customers / End Users")?.id, "INFORMED");
      add(pick(stakeholders, "Partners")?.id, "INFORMED");
      continue;
    }

    const responsible = item.isGate ? (pm ?? owner) : (owner ?? pm);
    const approver = item.approverStakeholderId
      ? stakeholders.find((s) => s.id === item.approverStakeholderId)
      : undefined;

    if (item.isGate && approver) {
      // A gate's approver is its Accountable person, always: whoever prepares the gate is someone else (the Project
      // Manager, else the owner, else the first other stakeholder). Alone in the register, the approver does both.
      const prepares = [pm, owner, ...stakeholders].find((s) => s && s.id !== approver.id);
      if (prepares) {
        add(prepares.id, "RESPONSIBLE");
        add(approver.id, "ACCOUNTABLE");
      } else add(approver.id, "ACCOUNTABLE_RESPONSIBLE");
    } else {
      // Responsible first, so Accountable can never take its place.
      const r = responsible ?? stakeholders.find((s) => s.id !== approver?.id) ?? stakeholders[0];
      add(r?.id, "RESPONSIBLE");

      // Ordinary work: the Project Manager (or, when the PM is doing it, someone else who is not the Sponsor), and the
      // Sponsor only as a last resort. A gate with no approver yet and the charter: the Sponsor.
      const candidates = isApprovalLevel(item)
        ? [approver, sponsor, ...stakeholders]
        : [...accountableCandidates(stakeholders), ...stakeholders];
      const a = candidates.find((s) => s && s.id !== r?.id);
      add(a?.id, "ACCOUNTABLE");
    }

    if (item.isGate || item.standardKey) {
      stakeholders
        .filter((s) => s.quadrant === "MANAGE_CLOSELY" && !used.has(s.id))
        .slice(0, 2)
        .forEach((s) => add(s.id, "CONSULTED"));
    }
    if (item.isGate)
      stakeholders
        .filter((s) => s.quadrant === "KEEP_INFORMED" && !used.has(s.id))
        .slice(0, 3)
        .forEach((s) => add(s.id, "INFORMED"));
    if (!item.isGate) addTopics();
  }
  return out;
}

/**
 * Keeps the cells that already satisfy the rules and fills in anything missing from the
 * deterministic default: the repair step after an AI answer. A missing Accountable can be
 * promoted from Consulted or Informed, or from several Responsible people (one always stays Responsible); a missing
 * Responsible likewise never comes from the Accountable person. Returns the repaired cells and a
 * plain-language list of what was filled in.
 */
export function completeRaci(
  items: readonly RaciWorkItem[],
  stakeholders: readonly RaciStakeholder[],
  cells: readonly RaciCell[]
): { cells: RaciCell[]; repairs: string[] } {
  // First the rule that is not a matter of filling a gap: a gate's approver is its Accountable person.
  const aligned = alignGateAccountable(items, stakeholders, dedupeCells(cells));
  let next = aligned.cells;
  const repairs: string[] = [...aligned.repairs];
  const fallback = defaultRaciFor(items, stakeholders);
  const pm = pick(stakeholders, PROJECT_MANAGER_NAME);
  const sponsor = pick(stakeholders, SPONSOR_NAME);
  const mineOf = (id: string) => next.filter((c) => c.activityId === id);
  for (const item of items) {
    const label = `${item.wbsCode} ${item.name}`.trim();
    const def = fallback.filter((c) => c.activityId === item.id);
    const defId = (role: "RESPONSIBLE" | "ACCOUNTABLE") =>
      def.find((c) =>
        role === "RESPONSIBLE" ? isResponsibleRole(c.role) : isAccountableRole(c.role)
      )?.stakeholderId;

    const accountable = mineOf(item.id).filter((c) => isAccountableRole(c.role));
    if (accountable.length > 1) {
      // Keep the first Accountable; the others were doing the work too, so they become Responsible.
      for (const extra of accountable.slice(1))
        next = setRole(next, item.id, extra.stakeholderId, "RESPONSIBLE");
      repairs.push(`${label}: kept one Accountable person.`);
    }
    if (!mineOf(item.id).some((c) => isResponsibleRole(c.role))) {
      const a = mineOf(item.id).find((c) => isAccountableRole(c.role))?.stakeholderId;
      // Never the Sponsor for ordinary work unless nobody else is left.
      const who = [
        defId("RESPONSIBLE"),
        pm?.id,
        ...others(stakeholders).map((s) => s.id),
        ...stakeholders.map((s) => s.id),
      ].find((id) => id && id !== a);
      if (who) {
        next = setRole(next, item.id, who, "RESPONSIBLE");
        repairs.push(`${label}: added a Responsible person.`);
      }
    }
    if (!mineOf(item.id).some((c) => isAccountableRole(c.role))) {
      const responsible = new Set(
        mineOf(item.id)
          .filter((c) => isResponsibleRole(c.role))
          .map((c) => c.stakeholderId)
      );
      const who = [
        defId("ACCOUNTABLE"),
        ...(isApprovalLevel(item)
          ? [pm?.id, sponsor?.id]
          : [...accountableCandidates(stakeholders).map((s) => s.id)]),
        ...stakeholders.map((s) => s.id),
      ].find((id) => id && !responsible.has(id));
      if (who) {
        next = setRole(next, item.id, who, "ACCOUNTABLE");
        repairs.push(`${label}: added an Accountable person.`);
      } else if (responsible.size >= 2) {
        // Everyone free is already Responsible: promote the Sponsor or Project Manager (or the first
        // one), leaving at least one Responsible person.
        const promote = [sponsor?.id, pm?.id, ...responsible].find(
          (id) => id && responsible.has(id)
        )!;
        next = setRole(next, item.id, promote, "ACCOUNTABLE");
        repairs.push(`${label}: made one of the Responsible people Accountable.`);
      }
    }
  }
  return { cells: next, repairs };
}

/**
 * The owner policy for a matrix a model wrote (after `completeRaci`): on ordinary work the Sponsor is neither Responsible
 * nor Accountable unless nobody else could be. An activity that breaks it gets its default cells back (the Project
 * Manager Responsible, someone who is not the Sponsor Accountable). Gates and the charter are left as they are.
 * Returns the cells and a line for each activity that was reset.
 */
export function applyOwnerPolicy(
  items: readonly RaciWorkItem[],
  stakeholders: readonly RaciStakeholder[],
  cells: readonly RaciCell[]
): { cells: RaciCell[]; repairs: string[] } {
  const sponsor = pick(stakeholders, SPONSOR_NAME);
  if (!sponsor) return { cells: [...cells], repairs: [] };
  const defaults = defaultRaciFor(items, stakeholders);
  const reset = new Set<string>();
  const repairs: string[] = [];
  for (const item of items) {
    const mine = cells.filter((c) => c.activityId === item.id);
    const sponsorRole = mine.find((c) => c.stakeholderId === sponsor.id)?.role;
    if (isApprovalLevel(item)) {
      // A gate or the charter: the Sponsor (or the chosen approver) stands behind it and the Project Manager prepares it.
      // The Sponsor is not the one doing the work, so a Responsible Sponsor here is put right too.
      if (!isResponsibleRole(sponsorRole)) continue;
      reset.add(item.id);
      repairs.push(
        `${`${item.wbsCode} ${item.name}`.trim()}: the Sponsor approves, the Project Manager prepares.`
      );
      continue;
    }
    // Work the plan gives to the Sponsor is the Sponsor's to do.
    if (roleKey(item.ownerRole) === roleKey(SPONSOR_NAME)) continue;
    if (!isResponsibleRole(sponsorRole) && !isAccountableRole(sponsorRole)) continue;
    const better = defaults
      .filter((c) => c.activityId === item.id)
      .some((c) => isAccountableRole(c.role) && c.stakeholderId !== sponsor.id);
    // Accountable is fine when there is nobody better; Responsible never is.
    if (sponsorRole === "ACCOUNTABLE" && !better) continue;
    reset.add(item.id);
    repairs.push(
      `${`${item.wbsCode} ${item.name}`.trim()}: the Sponsor is not responsible for day-to-day work; the Project Manager is.`
    );
  }
  if (reset.size === 0) return { cells: [...cells], repairs };
  return {
    cells: [
      ...cells.filter((c) => !reset.has(c.activityId)),
      ...defaults.filter((c) => reset.has(c.activityId)),
    ],
    repairs,
  };
}
