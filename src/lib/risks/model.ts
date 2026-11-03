import { z } from "zod";

/**
 * Risk register: pure model shared by the editor, the heat map, the server and the AI mapping.
 * The SCORE is always likelihood x impact, computed here and by the server; a score sent by a
 * client or written by an AI is never trusted.
 */

export const RISK_CATEGORIES = [
  "SCOPE",
  "SCHEDULE",
  "COST",
  "QUALITY",
  "RESOURCE",
  "STAKEHOLDER",
  "TECHNICAL",
  "EXTERNAL",
  "COMPLIANCE",
] as const;
export type RiskCategory = (typeof RISK_CATEGORIES)[number];

export const RISK_STRATEGIES = ["AVOID", "MITIGATE", "TRANSFER", "ACCEPT", "EXPLOIT"] as const;
export type RiskStrategy = (typeof RISK_STRATEGIES)[number];

export const RISK_STATUSES = ["OPEN", "MITIGATING", "CLOSED", "OCCURRED"] as const;
export type RiskStatus = (typeof RISK_STATUSES)[number];

export const CATEGORY_LABELS: Record<RiskCategory, string> = {
  SCOPE: "Scope",
  SCHEDULE: "Schedule",
  COST: "Cost",
  QUALITY: "Quality",
  RESOURCE: "Resource",
  STAKEHOLDER: "Stakeholder",
  TECHNICAL: "Technical",
  EXTERNAL: "External",
  COMPLIANCE: "Compliance",
};
export const STRATEGY_LABELS: Record<RiskStrategy, string> = {
  AVOID: "Avoid",
  MITIGATE: "Mitigate",
  TRANSFER: "Transfer",
  ACCEPT: "Accept",
  EXPLOIT: "Exploit",
};
export const STATUS_LABELS: Record<RiskStatus, string> = {
  OPEN: "Open",
  MITIGATING: "Mitigating",
  CLOSED: "Closed",
  OCCURRED: "Occurred",
};

export const riskScore = (likelihood: number, impact: number) => likelihood * impact;

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export const LEVEL_LABELS: Record<RiskLevel, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  CRITICAL: "Critical",
};

/** Standard 5x5 banding: 1-4 low, 5-9 medium, 10-14 high, 15-25 critical. */
export function riskLevel(score: number): RiskLevel {
  if (score >= 15) return "CRITICAL";
  if (score >= 10) return "HIGH";
  if (score >= 5) return "MEDIUM";
  return "LOW";
}

const scale = z.number().int().min(1).max(5);

export const riskRowSchema = z.object({
  id: z.string().min(1).max(100),
  title: z.string().trim().min(1, "Give the risk a title").max(200),
  description: z.string().trim().min(1, "Describe the risk").max(2000),
  category: z.enum(RISK_CATEGORIES),
  cause: z.string().trim().max(2000),
  likelihood: scale,
  impact: scale,
  strategy: z.enum(RISK_STRATEGIES),
  mitigationActions: z.string().trim().max(2000),
  ownerRole: z.string().trim().max(120),
  status: z.enum(RISK_STATUSES),
  trigger: z.string().trim().max(1000),
  workstreamId: z.string().min(1).max(100).nullable(),
  /** Activities this risk is linked to. */
  activityIds: z.array(z.string().min(1).max(100)).max(50),
});
export type RiskRowInput = z.infer<typeof riskRowSchema>;

/** A row as shown: with its computed score and level. */
export interface RiskRow extends RiskRowInput {
  score: number;
  level: RiskLevel;
}

export const MAX_RISKS = 200;
export const riskListSchema = z
  .array(riskRowSchema)
  .max(MAX_RISKS, `At most ${MAX_RISKS} risks per project`);

export const withScore = (r: RiskRowInput): RiskRow => {
  const score = riskScore(r.likelihood, r.impact);
  return { ...r, score, level: riskLevel(score) };
};

export const newRiskId = () => `new-${Math.random().toString(36).slice(2, 10)}`;
export const isNewRiskId = (id: string) => id.startsWith("new-");

/** Highest score first; ties keep their order. */
export function sortByScore<T extends { likelihood: number; impact: number }>(
  risks: readonly T[]
): T[] {
  return risks
    .map((r, i) => ({ r, i }))
    .sort(
      (a, b) =>
        riskScore(b.r.likelihood, b.r.impact) - riskScore(a.r.likelihood, a.r.impact) || a.i - b.i
    )
    .map((x) => x.r);
}

export interface HeatCell {
  likelihood: number;
  impact: number;
  score: number;
  level: RiskLevel;
  riskIds: string[];
}

/**
 * The 5x5 heat map as 25 cells, impact from 5 (top row) down to 1, likelihood from 1 to 5 across.
 * Closed risks are left off (they are no longer a threat); every other risk lands in exactly one cell.
 */
export function heatMap(
  risks: readonly { id: string; likelihood: number; impact: number; status: RiskStatus }[]
): HeatCell[][] {
  const rows: HeatCell[][] = [];
  for (let impact = 5; impact >= 1; impact--) {
    const row: HeatCell[] = [];
    for (let likelihood = 1; likelihood <= 5; likelihood++) {
      const score = riskScore(likelihood, impact);
      row.push({ likelihood, impact, score, level: riskLevel(score), riskIds: [] });
    }
    rows.push(row);
  }
  for (const r of risks) {
    if (r.status === "CLOSED") continue;
    if (!(r.likelihood >= 1 && r.likelihood <= 5 && r.impact >= 1 && r.impact <= 5)) continue;
    rows[5 - r.impact][r.likelihood - 1].riskIds.push(r.id);
  }
  return rows;
}

/** Counts of open risks per level, for the register's summary line. */
export function levelCounts(
  risks: readonly { likelihood: number; impact: number; status: RiskStatus }[]
): Record<RiskLevel, number> {
  const out: Record<RiskLevel, number> = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
  for (const r of risks)
    if (r.status !== "CLOSED") out[riskLevel(riskScore(r.likelihood, r.impact))]++;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Template fallback: 2 to 4 sensible risks per workstream, no AI
// ---------------------------------------------------------------------------------------------

type Draft = Omit<RiskRowInput, "id" | "workstreamId" | "activityIds" | "status" | "ownerRole"> & {
  ownerRole?: string;
};

const BASE: Draft[] = [
  {
    title: "Key tasks overrun their estimates",
    description:
      "Work in this area takes longer than planned, pushing back the tasks that depend on it.",
    category: "SCHEDULE",
    cause: "Estimates made early, with limited information.",
    likelihood: 3,
    impact: 4,
    strategy: "MITIGATE",
    mitigationActions:
      "Track progress every week, protect the critical path and use the project buffer deliberately.",
    trigger: "A task on the critical path is more than two working days behind.",
  },
  {
    title: "Key people are not available when needed",
    description:
      "People the work depends on are pulled onto other work, or are absent at a critical time.",
    category: "RESOURCE",
    cause: "Competing priorities and leave.",
    likelihood: 3,
    impact: 3,
    strategy: "MITIGATE",
    mitigationActions:
      "Agree availability up front, name a backup for each key role and book critical dates early.",
    trigger: "A named person declines or cannot commit to the dates.",
  },
];

const SPECIFIC: { when: RegExp; risks: Draft[] }[] = [
  {
    when: /venue|logistic|facilit|site|location|fit-?out|travel|catering/,
    risks: [
      {
        title: "Venue or site is not ready or available on time",
        description:
          "The place the work depends on is double-booked, delayed or unavailable on the required dates.",
        category: "EXTERNAL",
        cause: "Reliance on a third party and a fixed date.",
        likelihood: 2,
        impact: 5,
        strategy: "AVOID",
        mitigationActions:
          "Sign the contract early with clear dates and penalties; keep a shortlisted alternative.",
        trigger: "Contract not signed by the planned date.",
      },
      {
        title: "Permits or access are delayed",
        description: "Approvals, permits or access arrangements arrive later than needed.",
        category: "COMPLIANCE",
        cause: "Lead times of authorities and landlords.",
        likelihood: 2,
        impact: 4,
        strategy: "MITIGATE",
        mitigationActions: "Identify every approval at the start, apply early and track each one.",
        trigger: "An application has no response after the expected lead time.",
      },
    ],
  },
  {
    when: /marketing|registration|communication|promotion|engagement|attendee|audience|campaign|outreach/,
    risks: [
      {
        title: "Take-up or attendance is lower than planned",
        description: "Fewer people register, adopt or attend than the plan assumes.",
        category: "STAKEHOLDER",
        cause: "Weak or late promotion, or a clash with other events.",
        likelihood: 3,
        impact: 4,
        strategy: "MITIGATE",
        mitigationActions:
          "Start promotion early, track sign-ups weekly against a target and prepare a reminder push.",
        trigger: "Registrations are below 60% of target at the halfway point.",
      },
      {
        title: "Messages are not approved in time",
        description: "Communications wait for sign-off and go out late.",
        category: "SCHEDULE",
        cause: "Unclear approval path.",
        likelihood: 3,
        impact: 3,
        strategy: "MITIGATE",
        mitigationActions: "Agree the approval path and turnaround time before drafting.",
        trigger: "A draft has been waiting for approval for more than three working days.",
      },
    ],
  },
  {
    when: /financ|budget|procure|vendor|contract|supplier|sponsor|purchas/,
    risks: [
      {
        title: "Costs exceed the budget",
        description: "Actual costs rise above the approved budget.",
        category: "COST",
        cause: "Quotes change, scope grows, currency or price movements.",
        likelihood: 3,
        impact: 4,
        strategy: "MITIGATE",
        mitigationActions:
          "Fix prices in contracts, track cost against budget monthly and keep a contingency.",
        trigger: "Forecast cost is more than 5% over budget.",
      },
      {
        title: "A supplier fails to deliver or contracting is late",
        description:
          "A vendor delivers late, delivers poor quality or cannot be contracted in time.",
        category: "EXTERNAL",
        cause: "Dependence on third parties.",
        likelihood: 3,
        impact: 4,
        strategy: "TRANSFER",
        mitigationActions:
          "Use clear contracts with delivery dates and penalties; qualify a second supplier for critical items.",
        trigger: "A supplier misses a committed date.",
      },
    ],
  },
  {
    when: /\bit\b|system|technical|technology|integration|data|\bav\b|audio|security|platform|infrastructure|software|digital/,
    risks: [
      {
        title: "Technical failure or integration problem",
        description: "A system, tool or integration does not work as expected when it is needed.",
        category: "TECHNICAL",
        cause: "Untested components and late integration.",
        likelihood: 3,
        impact: 4,
        strategy: "MITIGATE",
        mitigationActions:
          "Test early and again before go-live, rehearse, and keep a manual fallback.",
        trigger: "A test fails or a rehearsal shows a defect.",
      },
      {
        title: "Security or data problem",
        description: "Personal or confidential data is exposed, lost or mishandled.",
        category: "COMPLIANCE",
        cause: "Insufficient controls on new tools or processes.",
        likelihood: 2,
        impact: 5,
        strategy: "AVOID",
        mitigationActions:
          "Review security and data protection before launch and limit access to what is needed.",
        trigger: "A review raises an unresolved security finding.",
      },
    ],
  },
  {
    when: /legal|compliance|regulat|governance|approval|audit/,
    risks: [
      {
        title: "A required approval or compliance step is missed",
        description: "A legal, regulatory or policy requirement is found late or not met.",
        category: "COMPLIANCE",
        cause: "Requirements not identified at the start.",
        likelihood: 2,
        impact: 5,
        strategy: "AVOID",
        mitigationActions:
          "List requirements at the start with Legal and Compliance and schedule each review.",
        trigger: "A requirement is raised after the plan was approved.",
      },
    ],
  },
  {
    when: /content|program|agenda|speaker|training|curriculum|session|workshop/,
    risks: [
      {
        title: "A key speaker or content provider drops out",
        description: "A person or provider the content depends on withdraws or cannot deliver.",
        category: "RESOURCE",
        cause: "Dependence on a few individuals.",
        likelihood: 3,
        impact: 4,
        strategy: "MITIGATE",
        mitigationActions: "Confirm commitments in writing and keep named backups.",
        trigger: "A confirmed contributor asks to change or cancel.",
      },
      {
        title: "Content is not ready on time",
        description: "Materials arrive late or below the required quality.",
        category: "QUALITY",
        cause: "Contributors deprioritise the deadline.",
        likelihood: 3,
        impact: 3,
        strategy: "MITIGATE",
        mitigationActions: "Set early deadlines with reminders and review drafts in stages.",
        trigger: "Materials are not received by the deadline.",
      },
    ],
  },
  {
    when: /project management|control|monitor/,
    risks: [
      {
        title: "Scope grows without agreement",
        description: "New requests are accepted informally, adding work without time or budget.",
        category: "SCOPE",
        cause: "No clear change control.",
        likelihood: 4,
        impact: 3,
        strategy: "MITIGATE",
        mitigationActions:
          "Use the change control process for every request and decide with the sponsor.",
        trigger: "More than two unplanned requests arrive in a week.",
      },
      {
        title: "Stakeholders are not aligned",
        description: "Key stakeholders disagree on priorities or lose confidence in the plan.",
        category: "STAKEHOLDER",
        cause: "Infrequent or inconsistent communication.",
        likelihood: 3,
        impact: 4,
        strategy: "MITIGATE",
        mitigationActions:
          "Follow the communication plan and escalate disagreements early to the sponsor.",
        trigger: "A key stakeholder raises a concern about direction.",
      },
    ],
  },
  {
    when: /delivery|execut|go-?live|launch|event|operat|cut-?over|rollout/,
    risks: [
      {
        title: "Disruption on the day of delivery",
        description: "An outage, weather, illness or no-shows disrupt delivery itself.",
        category: "EXTERNAL",
        cause: "Events outside the project's control at the most exposed moment.",
        likelihood: 2,
        impact: 5,
        strategy: "MITIGATE",
        mitigationActions:
          "Rehearse, prepare contingency plans for the main failures and name a decision maker for the day.",
        trigger: "A warning sign in the 48 hours before delivery.",
      },
    ],
  },
];

export const PROJECT_MANAGER_ROLE = "Project Manager";

const normTitle = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * The role that owns the most of a workstream's activities, by workstream id: who is really on the hook for a risk in
 * that workstream (Finance Partner for finance, Logistics Lead for the venue). The Project Manager is only named when
 * nobody else owns any of its work. A workstream with no owner roles is left out.
 */
export function workstreamOwnerRoles(
  activities: readonly { workstreamId: string; ownerRole?: string | null }[]
): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const a of activities) {
    const role = (a.ownerRole ?? "").trim();
    if (!a.workstreamId || !role) continue;
    const m = counts.get(a.workstreamId) ?? new Map<string, number>();
    m.set(role, (m.get(role) ?? 0) + 1);
    counts.set(a.workstreamId, m);
  }
  const out = new Map<string, string>();
  for (const [ws, m] of counts) {
    const ranked = [...m.entries()].sort((x, y) => y[1] - x[1]);
    const other = ranked.find(([r]) => r.toLowerCase() !== PROJECT_MANAGER_ROLE.toLowerCase());
    out.set(ws, (other ?? ranked[0])[0]);
  }
  return out;
}

/** One risk per title in a register: the first one stays, a repeat (any case or spacing) is dropped. */
export function dedupeRisksByTitle<T extends { title: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = normTitle(r.title);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * The open risks with the highest scores, at most `n`, and never the same title twice (an older register may repeat
 * one): used by the dashboard, the status deck and the status facts. Closed risks are left out.
 */
export function topOpenRisks<T extends { title: string; score: number; status: string }>(
  rows: readonly T[],
  n: number
): T[] {
  const open = rows
    .filter((r) => r.status.toLowerCase() !== "closed")
    .map((r, i) => ({ r, i }))
    .sort((a, b) => b.r.score - a.r.score || a.i - b.i)
    .map((x) => x.r);
  return dedupeRisksByTitle(open).slice(0, n);
}

/** Two risks that belong to any one workstream, named after it, so no title repeats across the project. */
function workstreamRisks(name: string): Draft[] {
  return [
    {
      title: `${name}: the scope of this work is not clear`,
      description: "People disagree about what is included, causing rework or gaps.",
      category: "SCOPE",
      cause: "Requirements not written down and agreed.",
      likelihood: 3,
      impact: 3,
      strategy: "MITIGATE",
      mitigationActions:
        "Write down the deliverables and agree them with the sponsor before starting.",
      trigger: "Two people describe the deliverable differently.",
    },
    {
      title: `${name}: decisions or inputs from others arrive late`,
      description: "The work waits for approvals, information or deliveries from other people.",
      category: "SCHEDULE",
      cause: "Dependencies on people outside the workstream.",
      likelihood: 3,
      impact: 3,
      strategy: "MITIGATE",
      mitigationActions: "List what the work needs from others, agree dates and chase weekly.",
      trigger: "An input is more than two working days late.",
    },
  ];
}

/**
 * Risks for one workstream that no other risk in `used` already has: up to two that fit its name, topped up to
 * `want` with the workstream-named ones. Adds what it returns to `used`.
 */
export function workstreamRiskDrafts(
  w: { name: string },
  used: Set<string>,
  want = 2,
  have = 0
): Draft[] {
  const name = w.name.toLowerCase();
  const specific = SPECIFIC.filter((s) => s.when.test(name))
    .flatMap((s) => s.risks)
    .filter((d) => !used.has(normTitle(d.title)));
  const picks: Draft[] = sortByScore(specific.map((d) => ({ ...d }))).slice(0, 2);
  const out: Draft[] = [];
  for (const d of [...picks, ...workstreamRisks(w.name)]) {
    if (have + out.length >= want && !picks.includes(d)) break;
    if (used.has(normTitle(d.title))) continue;
    used.add(normTitle(d.title));
    out.push(d);
  }
  return out;
}

/** The universal risks (overrun, people availability), as project-level rows, for those the register does not have yet. */
export function projectLevelRisks(used: Set<string>): RiskRowInput[] {
  const out: RiskRowInput[] = [];
  for (const d of BASE) {
    if (used.has(normTitle(d.title))) continue;
    used.add(normTitle(d.title));
    out.push({
      ...d,
      ownerRole: d.ownerRole ?? PROJECT_MANAGER_ROLE,
      id: newRiskId(),
      workstreamId: null,
      status: "OPEN",
      activityIds: [],
    });
  }
  return out;
}

/**
 * The no-AI register. The universal risks appear ONCE, at project level (no workstream); each workstream then gets up
 * to two that fit its name, topped up to two with ones named after it, so no title appears twice in the project. A risk
 * is owned by the role that owns most of its workstream's work (`ownerRoles`), and by the Project Manager only when
 * there is nobody else.
 */
export function templateRisks(
  workstreams: readonly { id: string; name: string }[],
  ownerRoles: ReadonlyMap<string, string> = new Map()
): RiskRowInput[] {
  if (workstreams.length === 0) return [];
  const used = new Set<string>();
  const out: RiskRowInput[] = projectLevelRisks(used);
  for (const w of workstreams) {
    const owner = ownerRoles.get(w.id) ?? PROJECT_MANAGER_ROLE;
    for (const d of workstreamRiskDrafts(w, used))
      out.push({
        ...d,
        ownerRole: d.ownerRole ?? owner,
        id: newRiskId(),
        workstreamId: w.id,
        status: "OPEN",
        activityIds: [],
      });
  }
  return out.slice(0, MAX_RISKS);
}
