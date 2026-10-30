import { isProjectType, type ProjectType } from "../project-types";
import type { Plan } from "../types";
import { buildTemplatePlan, type GoLiveRules, type TemplateDef } from "./dsl";
import { EVENT_CONFERENCE, MARKETING_CAMPAIGN, PRODUCT_LAUNCH } from "./defs-a";
import {
  DIGITAL_TRANSFORMATION,
  IT_IMPLEMENTATION,
  OFFICE_RELOCATION,
  PROCESS_IMPROVEMENT,
} from "./defs-b";
import {
  CONSTRUCTION_FITOUT,
  CUSTOM,
  MA_INTEGRATION,
  ORGANIZATIONAL_CHANGE,
  PROCUREMENT_ONBOARDING,
  TRAINING_PROGRAM,
} from "./defs-c";

/**
 * Built-in templates, one per project type. They double as the no-AI fallback:
 * the orchestrator calls `templatePlan(type)` when no provider is configured
 * or every provider fails. Each result is a full plan that already contains the
 * PMBOK standard artifacts and the four phase gates (see `ensureStandardItems`).
 */
const DEFS: Record<ProjectType, TemplateDef> = {
  EVENT_CONFERENCE,
  PRODUCT_LAUNCH,
  MARKETING_CAMPAIGN,
  IT_IMPLEMENTATION,
  DIGITAL_TRANSFORMATION,
  OFFICE_RELOCATION,
  PROCESS_IMPROVEMENT,
  ORGANIZATIONAL_CHANGE,
  PROCUREMENT_ONBOARDING,
  CONSTRUCTION_FITOUT,
  TRAINING_PROGRAM,
  MA_INTEGRATION,
  CUSTOM,
};

/**
 * What is delivery (after Go-Live Approval) and what is a readiness review (before it) in each template. Everything in the
 * CLOSING group is after Go-Live Approval too. See `GoLiveRules`.
 */
export const GO_LIVE_RULES: Record<ProjectType, GoLiveRules> = {
  EVENT_CONFERENCE: { afterGoLive: ["Execute Day 1", "Execute Day 2"] },
  PRODUCT_LAUNCH: {
    afterGoLive: ["Launch day campaign execution", "Launch"],
    beforeGoLive: ["Launch readiness review"],
  },
  MARKETING_CAMPAIGN: { afterGoLive: ["Campaign live: run and optimise"] },
  IT_IMPLEMENTATION: {
    afterGoLive: ["Cutover and go-live"],
    beforeGoLive: ["Go/no-go readiness review"],
  },
  DIGITAL_TRANSFORMATION: {
    afterGoLive: [
      "Wave 1: pilot capability delivery",
      "Pilot review and lessons applied",
      "Wave 2: scale to wider business",
      "Decommission legacy processes and systems",
    ],
  },
  OFFICE_RELOCATION: { afterGoLive: ["Pack, move and unpack by team", "Move complete"] },
  PROCESS_IMPROVEMENT: { afterGoLive: ["Train teams and roll out"] },
  ORGANIZATIONAL_CHANGE: { afterGoLive: ["Implement new structure, roles and processes"] },
  PROCUREMENT_ONBOARDING: {
    afterGoLive: [
      "Vendor master data, access and security set-up",
      "Kick-off and governance cadence",
      "Transition services and first deliverables",
    ],
  },
  // The works are the preparation for handover; what is delivered, handover and the defects period, is closing work.
  CONSTRUCTION_FITOUT: { afterGoLive: [] },
  TRAINING_PROGRAM: { afterGoLive: ["Deliver training sessions"] },
  MA_INTEGRATION: {
    afterGoLive: [
      "Day 1",
      "Operational and process integration",
      "Systems consolidation and data migration",
      "Finance, reporting and control integration",
    ],
  },
  // The generic template is all preparation for handover (acceptance included); handing over and reviewing are closing work.
  CUSTOM: { afterGoLive: [] },
};

/** A fresh plan (new ids every call) for a project type. Unknown types get the generic template. */
export function templatePlan(type: string): Plan {
  const key = isProjectType(type) ? type : "CUSTOM";
  return buildTemplatePlan(DEFS[key], GO_LIVE_RULES[key]);
}

export function templateDefinitions(): Record<ProjectType, TemplateDef> {
  return DEFS;
}
