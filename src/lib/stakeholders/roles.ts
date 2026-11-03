import { roleKey } from "./model";

/**
 * Owner roles ("Marketing Lead", "Finance Partner") against stakeholders already in the register ("Marketing &
 * Communications", "CFO / Finance"). They are the same function under another name: the plan's owner role must map to the
 * existing stakeholder, not add a second one. Pure.
 *
 * Two names are the same role when their keys are equal, or when they share a FUNCTIONAL word: what is left of the name
 * once words that only say "someone senior" (lead, manager, partner, director, ...) and "project" are removed. "Marketing
 * Lead" and "Marketing & Communications" share "marketing"; "Finance Partner" and "CFO / Finance" share "finance";
 * "Project Manager" has no functional word, so it only ever matches itself.
 */
const SENIORITY = new Set([
  "project",
  "lead",
  "manager",
  "partner",
  "director",
  "head",
  "officer",
  "team",
  "coordinator",
  "senior",
  "general",
  "and",
  "of",
  "the",
]);

export function functionalWords(name: string): string[] {
  return roleKey(name)
    .split(" ")
    .filter((w) => w && !SENIORITY.has(w));
}

export function sameRole(a: string, b: string): boolean {
  if (roleKey(a) === roleKey(b)) return true;
  const wa = functionalWords(a);
  const wb = functionalWords(b);
  return wa.length > 0 && wb.length > 0 && wa.some((w) => wb.includes(w));
}

/** The register entry that is this role: an exact name first, else the first one that is the same function. */
export function findRegisterRole<T extends { name: string }>(
  role: string,
  register: readonly T[]
): T | undefined {
  return (
    register.find((r) => roleKey(r.name) === roleKey(role)) ??
    register.find((r) => sameRole(r.name, role))
  );
}

/** The register's own name for a plan's owner role (the exact entry, else the same function), or null if it has none. */
export function registerNameFor(
  role: string,
  register: readonly { name: string }[]
): string | null {
  return findRegisterRole(role, register)?.name ?? null;
}

/** What a new register entry for a plan's owner role says about itself: a real description, concerns and how to engage. */
export interface RoleProfile {
  roleTitle: string;
  concerns: string;
  engagementStrategy: string;
}

const PROFILES: Record<string, RoleProfile> = {
  "programme lead": {
    roleTitle: "Designs and runs the programme, speakers and content",
    concerns: "Speaker commitments, content quality and a run-of-show that works on the day",
    engagementStrategy: "Weekly content check-in; confirm speakers and AV needs in writing.",
  },
  "program lead": {
    roleTitle: "Designs and runs the programme, speakers and content",
    concerns: "Speaker commitments, content quality and a run-of-show that works on the day",
    engagementStrategy: "Weekly content check-in; confirm speakers and AV needs in writing.",
  },
  "logistics lead": {
    roleTitle: "Runs the venue, suppliers, travel and on-site logistics",
    concerns: "Venue and supplier dates, set-up time and what is needed on site",
    engagementStrategy:
      "Weekly logistics check-in; share the run-of-show and set-up schedule early.",
  },
  "facilities lead": {
    roleTitle: "Provides space, access and on-site support",
    concerns: "Access, safety, space use and the dates the work needs the site",
    engagementStrategy: "Agree access and working hours early; walk the site before each phase.",
  },
  "marketing lead": {
    roleTitle: "Owns messaging, promotion and attendee communication",
    concerns: "Sign-up numbers, approved messages and the dates communications go out",
    engagementStrategy:
      "Weekly check-in on sign-ups against target; agree the approval path for messages.",
  },
  "sales lead": {
    roleTitle: "Brings sponsors, customers and revenue into the project",
    concerns: "Commitments made to partners and customers, and what they are promised",
    engagementStrategy:
      "Share the offer and deadlines up front; confirm every commitment in writing.",
  },
  "finance partner": {
    roleTitle: "Tracks the budget, payments and spend for the project",
    concerns: "Budget control, payment dates and accurate cost reporting",
    engagementStrategy:
      "Agree the budget baseline early; share cost-to-date and forecast every month.",
  },
  "change lead": {
    roleTitle: "Leads change management, communication and adoption",
    concerns: "How people are affected, how ready they are and how change is communicated",
    engagementStrategy: "Fortnightly adoption check-in; involve in every plan that affects people.",
  },
  "delivery lead": {
    roleTitle: "Leads the delivery of the solution, build and cutover",
    concerns: "Scope, build progress, test results and a safe cutover",
    engagementStrategy: "Weekly delivery stand-up; escalate blockers the same day.",
  },
  "quality lead": {
    roleTitle: "Owns testing and quality assurance",
    concerns: "Test coverage, defects and what is needed to sign off quality",
    engagementStrategy: "Agree entry and exit criteria for testing; weekly defect review.",
  },
  "learning lead": {
    roleTitle: "Owns learning design, content and delivery",
    concerns: "Learning outcomes, content readiness and attendance",
    engagementStrategy: "Weekly check-in on content and trainer readiness.",
  },
  "integration lead": {
    roleTitle: "Leads integration work across the organisations or systems",
    concerns: "Integration milestones, dependencies and risks between teams",
    engagementStrategy: "Weekly integration stand-up; one list of dependencies for everyone.",
  },
  "operations lead": {
    roleTitle: "Owns day-to-day operations that the project affects",
    concerns: "Service continuity and a smooth handover into operations",
    engagementStrategy: "Involve early in plans that change operations; agree handover criteria.",
  },
  "support lead": {
    roleTitle: "Owns support after go-live",
    concerns: "Readiness of support, knowledge and the volume of issues after launch",
    engagementStrategy: "Share the launch plan early; agree escalation routes before go-live.",
  },
  "creative lead": {
    roleTitle: "Owns creative direction and assets",
    concerns: "Clear briefs, review rounds and delivery dates for assets",
    engagementStrategy: "Agree the brief and review rounds up front; weekly asset check-in.",
  },
  hr: {
    roleTitle: "Owns people processes: roles, hiring, onboarding and policies",
    concerns: "Effect on roles and people, employment rules and communication to staff",
    engagementStrategy: "Involve before anything that affects staff; agree messages with them.",
  },
  contractor: {
    roleTitle: "Delivers the works or services under contract",
    concerns: "Clear scope, access, payment terms and realistic dates",
    engagementStrategy: "Weekly progress meeting; confirm instructions and changes in writing.",
  },
  trainers: {
    roleTitle: "Deliver the training sessions",
    concerns: "Content readiness, room or platform set-up and participant numbers",
    engagementStrategy:
      "Brief and prepare them before the first session; agree materials and timing.",
  },
};

/**
 * A profile for a role the plan names but the register lacks. Known roles have their own words; any other gets a
 * description made from its name, never the placeholder "Role" and never empty.
 */
export function profileForOwnerRole(role: string): RoleProfile {
  const known = PROFILES[roleKey(role)];
  if (known) return known;
  const what = role.trim().toLowerCase();
  return {
    roleTitle: `Owns the ${what} work in the plan and reports progress to the Project Manager`,
    concerns: `Clear scope, dates and the support the ${what} work needs from others`,
    engagementStrategy: "Weekly check-in on progress, risks and what they need from others.",
  };
}
