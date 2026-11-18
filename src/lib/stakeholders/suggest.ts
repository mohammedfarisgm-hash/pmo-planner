import {
  PROJECT_SCALES,
  PROJECT_TYPES,
  PROJECT_TYPE_LABELS,
  type ProjectScaleName,
  type ProjectType,
} from "@/lib/plan/project-types";
import type { SuggestStakeholdersOutput } from "@/lib/ai/schema/stakeholders";
import {
  newStakeholderId,
  quadrantFor,
  roleKey,
  type Attitude,
  type StakeholderRowInput,
} from "./model";

/** A role from the organization's stakeholder library, as the AI and the fallback see it. */
export interface LibraryRole {
  role: string;
  external: boolean;
  concerns: string | null;
}

export const MAX_SUGGESTIONS = 25;

const SCALE_RANK: Record<ProjectScaleName, number> = {
  SMALL: 0,
  MEDIUM: 1,
  LARGE: 2,
  ENTERPRISE: 3,
};

interface DefaultRole {
  /** Matches the seeded library names so a library entry and its default are recognised as one role. */
  name: string;
  role: string;
  external: boolean;
  power: number;
  interest: number;
  attitude: Attitude;
  concerns: string;
  strategy: string;
  minScale: ProjectScaleName;
  /** Project types this role applies to; omitted means every type. */
  types?: ProjectType[];
  /** Also suggested for "Custom" projects (whose type tells us nothing). */
  alsoCustom?: boolean;
}

const T = (...t: ProjectType[]) => t;

/**
 * The private-sector default stakeholders from the spec, with sensible starting
 * scores. These are suggestions: the user edits everything, and the quadrant is
 * always recomputed from the numbers.
 */
export const DEFAULT_ROLES: DefaultRole[] = [
  {
    name: "CEO / General Manager",
    role: "Sets direction and removes top-level blockers",
    external: false,
    power: 5,
    interest: 3,
    attitude: "NEUTRAL",
    concerns: "Strategic fit, return on investment and reputation",
    strategy: "Brief at milestones and gates; escalate only decisions that need their authority.",
    minScale: "LARGE",
  },
  {
    name: "Project Sponsor",
    role: "Owns the business case and funds the project",
    external: false,
    power: 5,
    interest: 5,
    attitude: "SUPPORTER",
    concerns: "Delivery against the business case, budget and timeline",
    strategy: "Weekly check-in; involve in every gate decision and change request.",
    minScale: "SMALL",
  },
  {
    name: "Steering Committee",
    role: "Oversees the project and approves key decisions",
    external: false,
    power: 5,
    interest: 4,
    attitude: "NEUTRAL",
    concerns: "Governance, key decisions and risk exposure",
    strategy: "Monthly steering meeting with a one-page status and a clear decision list.",
    minScale: "MEDIUM",
  },
  {
    name: "CFO / Finance",
    role: "Approves and tracks the budget",
    external: false,
    power: 4,
    interest: 3,
    attitude: "NEUTRAL",
    concerns: "Budget control, cash flow and cost reporting",
    strategy: "Agree the budget baseline early; share monthly cost-to-date and forecast.",
    minScale: "SMALL",
  },
  {
    name: "Procurement",
    role: "Runs vendor selection and contracts",
    external: false,
    power: 3,
    interest: 4,
    attitude: "NEUTRAL",
    concerns: "Vendor selection, contract terms and lead times",
    strategy: "Share the vendor needs list early so lead times are planned, not rushed.",
    minScale: "MEDIUM",
  },
  {
    name: "Legal & Compliance",
    role: "Reviews contracts and compliance obligations",
    external: false,
    power: 4,
    interest: 2,
    attitude: "NEUTRAL",
    concerns: "Contract risk and regulatory or policy compliance",
    strategy:
      "Book review time in the schedule; send contracts with context, not at the last minute.",
    minScale: "MEDIUM",
  },
  {
    name: "HR",
    role: "Supports staffing, training and people impact",
    external: false,
    power: 3,
    interest: 3,
    attitude: "NEUTRAL",
    concerns: "Staffing, training and the effect of change on people",
    strategy: "Involve early on staffing and communication of people-related changes.",
    minScale: "SMALL",
    types: T(
      "ORGANIZATIONAL_CHANGE",
      "TRAINING_PROGRAM",
      "MA_INTEGRATION",
      "OFFICE_RELOCATION",
      "DIGITAL_TRANSFORMATION"
    ),
    alsoCustom: true,
  },
  {
    name: "IT / Security",
    role: "Provides systems, integration and security review",
    external: false,
    power: 3,
    interest: 3,
    attitude: "NEUTRAL",
    concerns: "Security, integration effort and the support load afterwards",
    strategy: "Raise requirements early; get security sign-off before build, not after.",
    minScale: "SMALL",
    types: T(
      "IT_IMPLEMENTATION",
      "DIGITAL_TRANSFORMATION",
      "PRODUCT_LAUNCH",
      "OFFICE_RELOCATION",
      "MA_INTEGRATION",
      "PROCESS_IMPROVEMENT",
      "EVENT_CONFERENCE",
      "MARKETING_CAMPAIGN"
    ),
    alsoCustom: true,
  },
  {
    name: "Marketing & Communications",
    role: "Owns messaging, announcements and attendee or user communication",
    external: false,
    power: 3,
    interest: 4,
    attitude: "SUPPORTER",
    concerns: "Brand consistency, message timing and audience reach",
    strategy: "Agree the communication calendar and approval path up front.",
    minScale: "SMALL",
    types: T(
      "EVENT_CONFERENCE",
      "PRODUCT_LAUNCH",
      "MARKETING_CAMPAIGN",
      "ORGANIZATIONAL_CHANGE",
      "MA_INTEGRATION",
      "DIGITAL_TRANSFORMATION",
      "OFFICE_RELOCATION",
      "TRAINING_PROGRAM"
    ),
    alsoCustom: true,
  },
  {
    name: "Sales",
    role: "Brings customers and revenue into the project",
    external: false,
    power: 3,
    interest: 4,
    attitude: "SUPPORTER",
    concerns: "Revenue impact, customer commitments and sales readiness",
    strategy: "Share launch dates and talking points early; collect field feedback.",
    minScale: "SMALL",
    types: T("PRODUCT_LAUNCH", "MARKETING_CAMPAIGN", "EVENT_CONFERENCE", "MA_INTEGRATION"),
  },
  {
    name: "Operations",
    role: "Runs the day-to-day work the project changes",
    external: false,
    power: 3,
    interest: 4,
    attitude: "NEUTRAL",
    concerns: "Disruption to daily operations and workload",
    strategy: "Co-plan cut-over and busy periods; give clear notice of any operational impact.",
    minScale: "SMALL",
    types: T(
      "PRODUCT_LAUNCH",
      "PROCESS_IMPROVEMENT",
      "OFFICE_RELOCATION",
      "IT_IMPLEMENTATION",
      "DIGITAL_TRANSFORMATION",
      "ORGANIZATIONAL_CHANGE",
      "MA_INTEGRATION",
      "CONSTRUCTION_FITOUT"
    ),
    alsoCustom: true,
  },
  {
    name: "Customer Service",
    role: "Handles customer questions and issues after change",
    external: false,
    power: 2,
    interest: 4,
    attitude: "NEUTRAL",
    concerns: "Readiness to answer questions and any rise in support volume",
    strategy: "Train and brief before go-live; give a single route for escalations.",
    minScale: "MEDIUM",
    types: T(
      "PRODUCT_LAUNCH",
      "IT_IMPLEMENTATION",
      "DIGITAL_TRANSFORMATION",
      "PROCESS_IMPROVEMENT",
      "MARKETING_CAMPAIGN"
    ),
  },
  {
    name: "Facilities",
    role: "Provides space, access and on-site support",
    external: false,
    power: 3,
    interest: 3,
    attitude: "NEUTRAL",
    concerns: "Space, access, safety and set-up or move logistics",
    strategy: "Confirm space and access needs early; agree who is on site and when.",
    minScale: "SMALL",
    types: T("EVENT_CONFERENCE", "OFFICE_RELOCATION", "CONSTRUCTION_FITOUT", "TRAINING_PROGRAM"),
  },
  {
    name: "Quality",
    role: "Checks that the result meets the required standard",
    external: false,
    power: 3,
    interest: 3,
    attitude: "NEUTRAL",
    concerns: "Meeting quality standards and acceptance criteria",
    strategy: "Agree acceptance criteria up front; schedule inspections as milestones.",
    minScale: "MEDIUM",
    types: T(
      "PRODUCT_LAUNCH",
      "PROCESS_IMPROVEMENT",
      "CONSTRUCTION_FITOUT",
      "IT_IMPLEMENTATION",
      "MA_INTEGRATION"
    ),
  },
  {
    name: "External Vendors / Suppliers",
    role: "Deliver services and goods the project depends on",
    external: true,
    power: 2,
    interest: 4,
    attitude: "NEUTRAL",
    concerns: "Clear scope, timely payment and realistic deadlines",
    strategy: "Clear contracts and one named contact; regular delivery check-ins.",
    minScale: "SMALL",
  },
  {
    name: "Customers / End Users",
    role: "Use or attend what the project delivers",
    external: true,
    power: 2,
    interest: 4,
    attitude: "NEUTRAL",
    concerns: "Usability, value and minimal disruption",
    strategy: "Involve a representative group early; share what is coming and when.",
    minScale: "SMALL",
    types: T(
      "PRODUCT_LAUNCH",
      "MARKETING_CAMPAIGN",
      "IT_IMPLEMENTATION",
      "DIGITAL_TRANSFORMATION",
      "PROCESS_IMPROVEMENT",
      "EVENT_CONFERENCE",
      "TRAINING_PROGRAM",
      "ORGANIZATIONAL_CHANGE"
    ),
    alsoCustom: true,
  },
  {
    name: "Partners",
    role: "Co-deliver or co-promote with the organization",
    external: true,
    power: 3,
    interest: 3,
    attitude: "SUPPORTER",
    concerns: "Mutual benefit, visibility and commitments made",
    strategy: "Agree roles and benefits in writing; keep a shared plan and contact.",
    minScale: "MEDIUM",
    types: T(
      "PRODUCT_LAUNCH",
      "EVENT_CONFERENCE",
      "MARKETING_CAMPAIGN",
      "MA_INTEGRATION",
      "DIGITAL_TRANSFORMATION"
    ),
  },
  {
    name: "Regulators",
    role: "Grant approvals, permits or oversight",
    external: true,
    power: 5,
    interest: 2,
    attitude: "NEUTRAL",
    concerns: "Compliance with rules, permits and reporting duties",
    strategy: "Identify required approvals and lead times at the start; keep a formal record.",
    minScale: "MEDIUM",
    types: T(
      "CONSTRUCTION_FITOUT",
      "MA_INTEGRATION",
      "PRODUCT_LAUNCH",
      "DIGITAL_TRANSFORMATION",
      "PROCUREMENT_ONBOARDING",
      "OFFICE_RELOCATION"
    ),
  },
  {
    name: "Board",
    role: "Approves major investments and oversees strategy",
    external: false,
    power: 5,
    interest: 2,
    attitude: "NEUTRAL",
    concerns: "Strategic alignment, financial exposure and reputation",
    strategy: "Report through the sponsor at board cycles; bring decisions, not detail.",
    minScale: "ENTERPRISE",
  },
];

export function isProjectTypeKey(v: string): v is ProjectType {
  return (PROJECT_TYPES as readonly string[]).includes(v);
}

/** Maps the display label used in the AI context back to a project type key ("CUSTOM" when unknown). */
export function typeKeyFromLabel(label: string, customType?: string | null): ProjectType {
  if (customType) return "CUSTOM";
  return PROJECT_TYPES.find((k) => PROJECT_TYPE_LABELS[k] === label || k === label) ?? "CUSTOM";
}

export function scaleFromLabel(label: string): ProjectScaleName {
  return (
    PROJECT_SCALES.find((s) => s === label.toUpperCase()) ??
    PROJECT_SCALES.find((s) => label.toLowerCase().startsWith(s.toLowerCase())) ??
    "MEDIUM"
  );
}

function appliesTo(role: DefaultRole, type: ProjectType, scale: ProjectScaleName): boolean {
  if (SCALE_RANK[scale] < SCALE_RANK[role.minScale]) return false;
  if (!role.types) return true;
  if (type === "CUSTOM") return !!role.alsoCustom;
  return role.types.includes(type);
}

const clone = (r: DefaultRole): Omit<StakeholderRowInput, "id"> => ({
  name: r.name,
  roleTitle: r.role,
  isExternal: r.external,
  power: r.power,
  interest: r.interest,
  attitude: r.attitude,
  concerns: r.concerns,
  engagementStrategy: r.strategy,
  linkedUserId: null,
  contactEmail: null,
});

/**
 * The no-AI stakeholder list. Library roles come first: a library role that
 * matches a default uses its starting scores (and the library's own concerns
 * when it has them) if it is relevant to this type and scale; a library role
 * that matches no default is the organization's own and is always included.
 * Defaults the library does not cover follow, filtered by type and scale
 * (Board only for Enterprise, Regulators only where approvals are likely).
 */
export function templateStakeholders(input: {
  type: ProjectType;
  scale: ProjectScaleName;
  library: LibraryRole[];
}): StakeholderRowInput[] {
  const byKey = new Map(DEFAULT_ROLES.map((d) => [roleKey(d.name), d]));
  const out: Omit<StakeholderRowInput, "id">[] = [];
  const used = new Set<string>();

  for (const lib of input.library) {
    const key = roleKey(lib.role);
    if (used.has(key)) continue;
    const def = byKey.get(key);
    if (def) {
      if (!appliesTo(def, input.type, input.scale)) continue;
      out.push({
        ...clone(def),
        name: lib.role,
        isExternal: lib.external,
        concerns: lib.concerns?.trim() || def.concerns,
      });
    } else {
      out.push({
        name: lib.role,
        roleTitle: "Organization-defined stakeholder role",
        isExternal: lib.external,
        power: 3,
        interest: 3,
        attitude: "NEUTRAL",
        concerns: lib.concerns?.trim() || "To be confirmed with this stakeholder",
        engagementStrategy:
          "Confirm how they want to be involved and keep them informed of progress.",
        linkedUserId: null,
        contactEmail: null,
      });
    }
    used.add(key);
  }
  for (const def of DEFAULT_ROLES) {
    const key = roleKey(def.name);
    if (used.has(key) || !appliesTo(def, input.type, input.scale)) continue;
    out.push(clone(def));
    used.add(key);
  }
  return out.slice(0, MAX_SUGGESTIONS).map((r) => ({ ...r, id: newStakeholderId() }));
}

export interface MappedSuggestions {
  rows: StakeholderRowInput[];
  /** Plain-language notes about anything adjusted, shown to the user. */
  notes: string[];
}

/** A model sometimes answers with the column's own label ("Role"): that says nothing, so the role's name is used. */
export function realRoleTitle(title: string, fallback: string): string {
  const t = title.trim();
  return ["", "role", "title", "role title", "n/a", "tbd", "unknown"].includes(t.toLowerCase())
    ? fallback
    : t;
}

const clamp = (n: number) => Math.min(5, Math.max(1, Math.round(n)));

/**
 * Turns the model's answer into register rows. The model's output is untrusted:
 * duplicates are dropped, a `libraryRole` that is not in the library is ignored,
 * library roles keep their canonical name and internal/external flag, scores are
 * clamped, and the suggested quadrant is discarded in favour of the computed one.
 */
export function stakeholdersFromAI(
  output: SuggestStakeholdersOutput,
  library: LibraryRole[],
  threshold: number
): MappedSuggestions {
  const libByKey = new Map(library.map((l) => [roleKey(l.role), l]));
  const seen = new Set<string>();
  const notes: string[] = [];
  const rows: StakeholderRowInput[] = [];
  let recalculated = 0;

  for (const s of output.stakeholders) {
    const lib = s.libraryRole ? libByKey.get(roleKey(s.libraryRole)) : undefined;
    const name = (lib?.role ?? s.name).trim();
    const key = roleKey(name);
    if (!key || seen.has(key)) {
      if (key) notes.push(`Dropped a duplicate suggestion for "${name}".`);
      continue;
    }
    seen.add(key);
    const power = clamp(s.power);
    const interest = clamp(s.interest);
    if (quadrantFor(power, interest, threshold) !== s.suggestedQuadrant) recalculated++;
    rows.push({
      id: newStakeholderId(),
      name,
      roleTitle: realRoleTitle(s.roleTitle, name),
      isExternal: lib ? lib.external : s.isExternal,
      power,
      interest,
      attitude: s.attitude,
      concerns: s.concerns.trim() || lib?.concerns?.trim() || "",
      engagementStrategy: s.engagementStrategy.trim(),
      linkedUserId: null,
      contactEmail: null,
    });
    if (rows.length >= MAX_SUGGESTIONS) break;
  }
  if (recalculated)
    notes.push(
      `${recalculated} suggested quadrant${recalculated === 1 ? " was" : "s were"} recalculated from power and interest using your organization's threshold.`
    );
  return { rows, notes };
}

/** Rows from `suggested` whose role is not already in `existing` (for "suggest more"). */
export function onlyNewRoles(
  existing: { name: string }[],
  suggested: StakeholderRowInput[]
): StakeholderRowInput[] {
  const have = new Set(existing.map((e) => roleKey(e.name)));
  return suggested.filter((s) => !have.has(roleKey(s.name)));
}
