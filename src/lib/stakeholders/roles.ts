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
  /** Where the role sits on the power/interest grid when it is not the usual 3 / 4 of a working role. */
  power?: number;
  interest?: number;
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
 * The other owner roles the built-in plans name. Without an entry a role fell back to the sentence made from its name
 * ("Owns the steering committee work in the plan and reports progress to the Project Manager"), which is wrong for a body
 * that oversees the project, and says nothing for the rest. `tests/unit/stakeholders/owner-role-profiles.test.ts` checks that
 * every owner role of every built-in plan has words of its own.
 */
const p = (
  roleTitle: string,
  concerns: string,
  engagementStrategy: string,
  power?: number,
  interest?: number
): RoleProfile => ({ roleTitle, concerns, engagementStrategy, power, interest });

const MORE_PROFILES: [string, RoleProfile][] = [
  [
    "Steering Committee",
    p(
      "Oversees the project and approves key decisions",
      "Governance, key decisions and risk exposure",
      "Monthly steering meeting with a one-page status and a clear decision list.",
      5,
      4
    ),
  ],
  [
    "Project Sponsor",
    p(
      "Owns the business case and funds the project",
      "Delivery against the business case, budget and timeline",
      "Weekly check-in; involve in every gate decision and change request.",
      5,
      5
    ),
  ],
  [
    "Project Manager",
    p(
      "Plans and delivers the project",
      "Delivering on time, within scope and budget",
      "Runs the project day to day.",
      4,
      5
    ),
  ],
  [
    "Procurement",
    p(
      "Runs vendor selection and contracts",
      "Vendor selection, contract terms and lead times",
      "Share the vendor needs list early so lead times are planned, not rushed."
    ),
  ],
  [
    "Legal & Compliance",
    p(
      "Reviews contracts and compliance obligations",
      "Contract risk and regulatory or policy compliance",
      "Book review time in the schedule; send contracts with context, not at the last minute.",
      4,
      2
    ),
  ],
  [
    "IT / Security",
    p(
      "Provides and secures the systems the project depends on",
      "Security, integrations, access and system capacity",
      "Involve at design time; agree environments, access and security reviews in the plan.",
      4,
      3
    ),
  ],
  [
    "Product Manager",
    p(
      "Owns the product, its scope and its launch decisions",
      "Product readiness, positioning and what is promised to customers",
      "Weekly product review; agree launch criteria and scope changes together.",
      4,
      5
    ),
  ],
  [
    "Communications Lead",
    p(
      "Plans and writes the project's communications",
      "Clear, timely and approved messages for each audience",
      "Agree the message calendar and the approval path; weekly check-in."
    ),
  ],
  [
    "Customer Service Lead",
    p(
      "Prepares the customer service team for the change",
      "Readiness of the team, expected contact volumes and answers to customer questions",
      "Share what changes for customers early; agree briefing and escalation routes."
    ),
  ],
  [
    "Marketing Analyst",
    p(
      "Measures campaign results and audience response",
      "Reliable tracking, clear targets and timely data",
      "Agree the measures up front; share results every week.",
      2,
      4
    ),
  ],
  [
    "Digital Marketing Lead",
    p(
      "Runs the digital channels and paid campaigns",
      "Channel budgets, creative deadlines and campaign performance",
      "Weekly performance review; agree changes to spend and creative quickly."
    ),
  ],
  [
    "Media Planner",
    p(
      "Plans and books the media for the campaign",
      "Booking deadlines, budgets and audience reach",
      "Confirm the media plan and booking dates early; weekly check on delivery.",
      2,
      4
    ),
  ],
  [
    "Business Analyst",
    p(
      "Gathers and documents the requirements",
      "Clear requirements, access to the right people and agreed priorities",
      "Weekly requirements review; confirm sign-off of each set of requirements."
    ),
  ],
  [
    "Solution Architect",
    p(
      "Designs the solution and how its parts fit together",
      "A sound design, technical risks and decisions made in time",
      "Design reviews at each stage; raise technical decisions with options."
    ),
  ],
  [
    "Integration Engineer",
    p(
      "Builds and tests the integrations between systems",
      "Stable interfaces, test environments and data from other systems",
      "Weekly integration check; one shared list of interfaces and their status.",
      2,
      4
    ),
  ],
  [
    "Data Lead",
    p(
      "Owns data migration, quality and reporting",
      "Data quality, migration rehearsals and cut-over timing",
      "Agree migration rehearsals in the plan; report data issues weekly."
    ),
  ],
  [
    "Business Lead",
    p(
      "Represents the business area that will use the outcome",
      "That the outcome fits how the business works, and the readiness of its people",
      "Weekly check-in; involve in design decisions and acceptance.",
      4,
      4
    ),
  ],
  [
    "Training Lead",
    p(
      "Plans and delivers the training for the people affected",
      "Training content, dates and attendance",
      "Agree the training plan early; report readiness before go-live."
    ),
  ],
  [
    "Transformation Lead",
    p(
      "Leads the transformation across its workstreams",
      "Benefits, the pace of change and alignment between workstreams",
      "Weekly programme review; escalate conflicts between workstreams early.",
      4,
      5
    ),
  ],
  [
    "PMO Lead",
    p(
      "Sets the project standards and reports across the portfolio",
      "Consistent reporting, governance and use of the method",
      "Share status in the standard format; involve in gate reviews."
    ),
  ],
  [
    "Enterprise Architect",
    p(
      "Keeps the solution in line with the organisation's architecture",
      "Fit with standards, reuse and long-term cost",
      "Architecture review at design stage; agree exceptions in writing.",
      4,
      3
    ),
  ],
  [
    "Process Owner",
    p(
      "Owns the process being changed and its results",
      "Process performance, the people who run it and a controlled change",
      "Involve in every design decision; agree the measures of success.",
      4,
      5
    ),
  ],
  [
    "Process Analyst",
    p(
      "Maps and measures the process and its improvements",
      "Access to data and to the people who run the process",
      "Weekly working session; share findings as they come.",
      2,
      4
    ),
  ],
  [
    "Business Owner",
    p(
      "Owns the business outcome and accepts the result",
      "Benefits delivered, cost and disruption to operations",
      "Fortnightly review; involve in acceptance and go-live decisions.",
      5,
      4
    ),
  ],
  [
    "Evaluation Panel",
    p(
      "Evaluates the bids and recommends the supplier",
      "A fair, documented evaluation against agreed criteria",
      "Brief on criteria and scoring before bids arrive; book evaluation time in advance.",
      4,
      3
    ),
  ],
  [
    "Architect / Designer",
    p(
      "Designs the space and produces the drawings",
      "A clear brief, timely approvals and design changes under control",
      "Design reviews at each stage; confirm changes and approvals in writing."
    ),
  ],
  [
    "Engineer",
    p(
      "Designs and checks the technical and building services",
      "Technical requirements, coordination with the design and site access",
      "Coordinate through design reviews; confirm technical decisions in writing.",
      3,
      3
    ),
  ],
  [
    "Quantity Surveyor",
    p(
      "Estimates and controls the cost of the works",
      "Accurate quantities, variations and payment valuations",
      "Monthly cost report; agree every variation before the work is done."
    ),
  ],
  [
    "Instructional Designer",
    p(
      "Designs the learning content and materials",
      "Clear learning outcomes, time from subject experts and review rounds",
      "Agree outcomes and review rounds up front; weekly content check-in.",
      2,
      4
    ),
  ],
  [
    "Learning Coordinator",
    p(
      "Organises sessions, rooms, invitations and attendance",
      "Dates, rooms or platforms and participant lists",
      "Weekly logistics check; confirm each session a week ahead.",
      2,
      4
    ),
  ],
];
for (const [name, profile] of MORE_PROFILES) PROFILES[roleKey(name)] ??= profile;

/** True when the words of a profile are the fallback made from the role's name (no entry of its own). */
export const isGenericProfile = (profile: RoleProfile) =>
  /reports progress to the Project Manager$/.test(profile.roleTitle);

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
