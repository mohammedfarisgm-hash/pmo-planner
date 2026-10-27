import { PROJECT_TYPE_LABELS, PROJECT_TYPES, type ProjectType } from "./project-types";

export interface FallbackQuestion {
  question: string;
  rationale: string;
  options: string[] | null;
}

const YES_NO_TBD = ["Yes", "No", "Not decided yet"];

/**
 * No-AI fallback for Step 2: a few high-impact, type-specific questions.
 * Only used when no provider is configured or all fail.
 */
const BY_TYPE: Record<ProjectType, FallbackQuestion[]> = {
  EVENT_CONFERENCE: [
    {
      question: "Is the venue already booked?",
      rationale: "Removes venue search and contracting from the plan and fixes the date window.",
      options: YES_NO_TBD,
    },
    {
      question: "Will the event be in person, virtual or hybrid?",
      rationale: "Changes logistics, AV, platform and registration work.",
      options: ["In person", "Virtual", "Hybrid"],
    },
    {
      question: "Do you need external sponsors or exhibitors?",
      rationale: "Adds a sponsorship workstream, contracts and finance tracking.",
      options: YES_NO_TBD,
    },
    {
      question: "Are international speakers or attendees expected (travel, visas)?",
      rationale: "Adds travel, visa and accommodation lead times.",
      options: YES_NO_TBD,
    },
  ],
  PRODUCT_LAUNCH: [
    {
      question: "Is the product already built and tested, or still in development?",
      rationale: "Decides whether readiness work belongs in this plan.",
      options: ["Ready", "In development", "Not started"],
    },
    {
      question: "Does the launch need regulatory or compliance approval?",
      rationale: "Adds approval activities and long lead times.",
      options: YES_NO_TBD,
    },
    {
      question: "Which markets or channels are in scope for launch day?",
      rationale: "Sets the size of the go-to-market and sales-enablement work.",
      options: null,
    },
    {
      question: "Is there a hard external date (trade show, season, contract)?",
      rationale: "Makes schedule fit and scope trade-offs critical.",
      options: YES_NO_TBD,
    },
  ],
  MARKETING_CAMPAIGN: [
    {
      question: "Which channels will the campaign use (paid, social, email, events, PR)?",
      rationale: "Determines the channel workstreams and asset formats.",
      options: null,
    },
    {
      question: "Is the creative produced in-house or by an agency?",
      rationale: "Changes procurement, review cycles and durations.",
      options: ["In-house", "Agency", "Mixed"],
    },
    {
      question: "Is a fixed media budget already approved?",
      rationale: "Affects buying lead times and scope.",
      options: YES_NO_TBD,
    },
  ],
  IT_IMPLEMENTATION: [
    {
      question: "Is data migration from an existing system in scope?",
      rationale: "Adds migration, reconciliation and cutover work.",
      options: YES_NO_TBD,
    },
    {
      question: "Does the system need to integrate with existing systems (ERP, CRM, identity)?",
      rationale: "Adds integration design, build and testing.",
      options: YES_NO_TBD,
    },
    {
      question: "Is the vendor or platform already selected?",
      rationale: "Removes selection and contracting work if decided.",
      options: YES_NO_TBD,
    },
    {
      question: "How many users must be trained and in how many locations?",
      rationale: "Sizes the training and change workstream.",
      options: null,
    },
    {
      question: "Are there security or compliance reviews required before go-live?",
      rationale: "Adds review gates and lead times.",
      options: YES_NO_TBD,
    },
  ],
  DIGITAL_TRANSFORMATION: [
    {
      question: "Is the target operating model already defined?",
      rationale: "Decides whether design work is part of this plan.",
      options: YES_NO_TBD,
    },
    {
      question: "Will the work be delivered in waves or as a single release?",
      rationale: "Changes the delivery structure and dependencies.",
      options: ["Waves", "Single release", "Not decided"],
    },
    {
      question: "Which business units are affected first?",
      rationale: "Sets pilot scope and change management effort.",
      options: null,
    },
    {
      question: "Is the business case and funding approved?",
      rationale: "Decides whether business-case work is in scope.",
      options: YES_NO_TBD,
    },
  ],
  OFFICE_RELOCATION: [
    {
      question: "Has the new site been selected and the lease signed?",
      rationale: "Removes site search and lease negotiation from the plan.",
      options: YES_NO_TBD,
    },
    {
      question: "Does the new space need a fit-out before move-in?",
      rationale: "Adds design, contractor and permit work.",
      options: YES_NO_TBD,
    },
    {
      question: "Approximately how many staff are moving?",
      rationale: "Sizes the move, IT and communications work.",
      options: null,
    },
  ],
  PROCESS_IMPROVEMENT: [
    {
      question: "Is the current process already documented and measured?",
      rationale: "Decides whether baseline work is needed.",
      options: YES_NO_TBD,
    },
    {
      question: "Will the improvement require system or tool changes?",
      rationale: "Adds IT work and testing.",
      options: YES_NO_TBD,
    },
    {
      question: "Which teams or locations will adopt the new process?",
      rationale: "Sizes the rollout and training.",
      options: null,
    },
  ],
  ORGANIZATIONAL_CHANGE: [
    {
      question: "Does the change affect roles, reporting lines or headcount?",
      rationale: "Adds HR, legal and consultation work.",
      options: YES_NO_TBD,
    },
    {
      question: "Is executive sponsorship confirmed?",
      rationale: "A missing sponsor is the biggest risk and adds early alignment work.",
      options: YES_NO_TBD,
    },
    {
      question: "How many employees are affected, and across how many locations?",
      rationale: "Sizes communication and training.",
      options: null,
    },
  ],
  PROCUREMENT_ONBOARDING: [
    {
      question: "Is a formal tender (RFP) required by policy for this spend?",
      rationale: "Adds RFP preparation, evaluation and approval time.",
      options: YES_NO_TBD,
    },
    {
      question: "Is a preferred vendor already identified?",
      rationale: "May shorten selection to a justification and negotiation.",
      options: YES_NO_TBD,
    },
    {
      question: "Does the vendor need access to company systems or data?",
      rationale: "Adds security review and access set-up.",
      options: YES_NO_TBD,
    },
  ],
  CONSTRUCTION_FITOUT: [
    {
      question: "Are design drawings and authority permits already approved?",
      rationale: "Removes design and permit lead times from the plan.",
      options: YES_NO_TBD,
    },
    {
      question: "Is a main contractor already appointed?",
      rationale: "Removes tendering and award work.",
      options: YES_NO_TBD,
    },
    {
      question: "Are there long-lead items (specialist equipment, imported materials)?",
      rationale: "Adds early ordering and delivery dependencies.",
      options: YES_NO_TBD,
    },
    {
      question: "Must the site stay operational during works?",
      rationale: "Adds phasing and safety constraints.",
      options: YES_NO_TBD,
    },
  ],
  TRAINING_PROGRAM: [
    {
      question: "Does the content already exist, or must it be developed?",
      rationale: "Decides the size of content development work.",
      options: ["Exists", "Partly", "Must be developed"],
    },
    {
      question: "Will training be delivered in person, online or blended?",
      rationale: "Changes logistics, platform and trainer work.",
      options: ["In person", "Online", "Blended"],
    },
    {
      question: "How many participants, in how many cohorts?",
      rationale: "Sizes scheduling, trainers and delivery duration.",
      options: null,
    },
  ],
  MA_INTEGRATION: [
    {
      question: "Has the deal closed, and when is the target Day 1?",
      rationale: "Anchors the integration timeline and Day-1 readiness work.",
      options: null,
    },
    {
      question: "Which functions are in integration scope (IT, finance, HR, operations, sales)?",
      rationale: "Defines the workstreams.",
      options: null,
    },
    {
      question: "Are there regulatory or antitrust conditions still open?",
      rationale: "Adds approval dependencies before integration can start.",
      options: YES_NO_TBD,
    },
    {
      question: "Will brands, systems or sites be consolidated?",
      rationale: "Adds consolidation and migration workstreams.",
      options: YES_NO_TBD,
    },
  ],
  CUSTOM: [
    {
      question: "What does a successful outcome look like, and how will it be measured?",
      rationale: "Defines deliverables and acceptance work.",
      options: null,
    },
    {
      question: "Are there external parties (vendors, regulators, partners) the plan depends on?",
      rationale: "Adds procurement, approval and lead-time dependencies.",
      options: YES_NO_TBD,
    },
    {
      question: "Is there a fixed deadline or budget that cannot move?",
      rationale: "Decides how aggressively to trade scope for schedule.",
      options: YES_NO_TBD,
    },
  ],
};

export function fallbackQuestions(
  typeLabelOrKey: string,
  customType?: string | null
): FallbackQuestion[] {
  const key = (PROJECT_TYPES.find(
    (k) => k === typeLabelOrKey || PROJECT_TYPE_LABELS[k] === typeLabelOrKey
  ) ?? "CUSTOM") as ProjectType;
  void customType;
  return BY_TYPE[key];
}
