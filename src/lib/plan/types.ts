import { z } from "zod";
import { isValidDay } from "@/lib/scheduler/calendar";

export const PROCESS_GROUPS = [
  "INITIATING",
  "PLANNING",
  "EXECUTING",
  "MONITORING_CONTROLLING",
  "CLOSING",
] as const;
export type ProcessGroup = (typeof PROCESS_GROUPS)[number];

export const PROCESS_GROUP_LABELS: Record<ProcessGroup, string> = {
  INITIATING: "Initiating",
  PLANNING: "Planning",
  EXECUTING: "Executing",
  MONITORING_CONTROLLING: "Monitoring & Controlling",
  CLOSING: "Closing",
};

export const DEPENDENCY_TYPES = ["FS", "SS", "FF", "SF"] as const;
export type DependencyType = (typeof DEPENDENCY_TYPES)[number];

/**
 * In-memory plan model used by the WBS editor, the AI capabilities and (in
 * Phase 5) the scheduler. Ids are client-stable strings: real DB ids once
 * saved, `new-...` ids for rows created in the editor before saving.
 * Durations are WORKING DAYS. Nothing here holds a date: dates belong to the
 * scheduler.
 */
export interface PlanDependency {
  predecessorId: string;
  type: DependencyType;
  lagDays: number; // negative = lead
}

export interface PlanActivity {
  id: string;
  workstreamId: string;
  parentId: string | null;
  /** Derived from tree position by `renumber()`; never edited by hand. */
  wbsCode: string;
  name: string;
  description: string;
  deliverable: string;
  processGroup: ProcessGroup;
  durationO: number;
  durationM: number;
  durationP: number;
  effortHours: number | null;
  ownerRole: string;
  isMilestone: boolean;
  isGate: boolean;
  /** Set for PMBOK standard artifacts and phase gates so they can be recognised after renames. */
  standardKey: string | null;
  dependencies: PlanDependency[];
  /**
   * "Start no earlier than", a calendar day set by dragging a bar or in the activity editor. Optional:
   * a payload that leaves it out leaves the stored constraint alone; `null` removes it.
   */
  startNoEarlierThan?: string | null;
  /**
   * "Execute Day N": this activity is the Nth day (1-based) of the event. It is stored by NUMBER, never by date, so a
   * plan reused for another event is pinned to that event's own days. The server owns it (like `standardKey`): it
   * comes from the database, never from an editor payload.
   */
  eventDay?: number | null;
  /**
   * "As late as possible": with an event, the work is scheduled so that it finishes on the working day before Event
   * Day 1 (set-up, rehearsal, final readiness review) instead of as early as its links allow. A plan decision, saved
   * with the plan; no effect without event dates.
   */
  finishBeforeEvent?: boolean;
  /**
   * Held to the LAST day of the event, like an "Execute Day N" activity (tear-down): it happens on that day, after the
   * programme, even when it is a weekend day, instead of being pushed to the next working day.
   */
  heldToLastEventDay?: boolean;
}

export interface PlanWorkstream {
  id: string;
  name: string;
  description: string;
}

export interface Plan {
  workstreams: PlanWorkstream[];
  /** Flat list. Display order = array order within the same parent. */
  activities: PlanActivity[];
}

// ---- Zod schemas for editor payloads (validated server-side on every save) ----

const days = z.number().finite().min(0).max(2000);

export const planDependencySchema = z.object({
  predecessorId: z.string().min(1).max(100),
  type: z.enum(DEPENDENCY_TYPES),
  lagDays: z.number().int().min(-500).max(500),
});

export const planActivitySchema = z.object({
  id: z.string().min(1).max(100),
  workstreamId: z.string().min(1).max(100),
  parentId: z.string().min(1).max(100).nullable(),
  wbsCode: z.string().max(60),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(4000),
  deliverable: z.string().max(1000),
  processGroup: z.enum(PROCESS_GROUPS),
  durationO: days,
  durationM: days,
  durationP: days,
  effortHours: z.number().finite().min(0).max(1_000_000).nullable(),
  ownerRole: z.string().max(120),
  isMilestone: z.boolean(),
  isGate: z.boolean(),
  standardKey: z.string().max(60).nullable(),
  dependencies: z.array(planDependencySchema).max(60),
  startNoEarlierThan: z
    .string()
    .refine(isValidDay, "Use a real date (YYYY-MM-DD)")
    .nullable()
    .optional(),
  eventDay: z.number().int().min(1).max(60).nullable().optional(),
  finishBeforeEvent: z.boolean().optional(),
  heldToLastEventDay: z.boolean().optional(),
});

export const planWorkstreamSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000),
});

export const planSchema = z.object({
  workstreams: z.array(planWorkstreamSchema).max(60),
  activities: z.array(planActivitySchema).max(2000),
});
