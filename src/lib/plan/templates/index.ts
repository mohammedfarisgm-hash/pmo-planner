import { isProjectType, type ProjectType } from "../project-types";
import type { Plan } from "../types";
import { buildTemplatePlan, type TemplateDef } from "./dsl";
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

/** A fresh plan (new ids every call) for a project type. Unknown types get the generic template. */
export function templatePlan(type: string): Plan {
  return buildTemplatePlan(DEFS[isProjectType(type) ? type : "CUSTOM"]);
}

export function templateDefinitions(): Record<ProjectType, TemplateDef> {
  return DEFS;
}
