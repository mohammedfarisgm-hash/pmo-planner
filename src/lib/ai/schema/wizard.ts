import { z } from "zod";
import { DEPENDENCY_TYPES, PROCESS_GROUPS } from "@/lib/plan/types";

/**
 * Output schemas for the Phase 3 capabilities. Rules:
 *  - `.nullable()` instead of `.optional()` (strict structured-output modes require every key).
 *  - No dates anywhere: the AI proposes structure, durations (working days) and links only.
 *  - Activities are addressed by a short `key` the model invents ("a1", "venue-contract");
 *    dependencies refer to those keys. Real ids and WBS codes are assigned by our code.
 */

export const clarifyingQuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(5).max(300),
        /** What in the plan this answer would materially change. */
        rationale: z.string().min(5).max(400),
        /** Optional quick answers (e.g. "Yes", "No", "Not decided"); null for free text. */
        options: z.array(z.string().min(1).max(80)).max(6).nullable(),
      })
    )
    .min(1)
    .max(6),
});
export type ClarifyingQuestionsOutput = z.infer<typeof clarifyingQuestionsSchema>;

const aiDependency = z.object({
  key: z.string().min(1).max(60),
  type: z.enum(DEPENDENCY_TYPES),
  lagDays: z.number().int().min(-60).max(60),
});

export const aiActivitySchema = z.object({
  key: z.string().min(1).max(60),
  /** Key of the parent activity in this same response, or null for a top-level activity. */
  parentKey: z.string().min(1).max(60).nullable(),
  name: z.string().min(2).max(200),
  description: z.string().max(1500),
  deliverable: z.string().max(500),
  processGroup: z.enum(PROCESS_GROUPS),
  durationO: z.number().min(0).max(1000),
  durationM: z.number().min(0).max(1000),
  durationP: z.number().min(0).max(1000),
  effortHours: z.number().min(0).max(100000).nullable(),
  ownerRole: z.string().max(120),
  isMilestone: z.boolean(),
  isGate: z.boolean(),
  dependsOn: z.array(aiDependency).max(20),
});
export type AIActivity = z.infer<typeof aiActivitySchema>;

export const aiWorkstreamSchema = z.object({
  name: z.string().min(2).max(200),
  description: z.string().max(1000),
  activities: z.array(aiActivitySchema).min(1).max(120),
});

export const generateWbsSchema = z.object({
  workstreams: z.array(aiWorkstreamSchema).min(3).max(14),
});
export type GenerateWbsOutput = z.infer<typeof generateWbsSchema>;

/** Used by "Regenerate this stream" and "Ask AI to add activities for X". */
export const sectionActivitiesSchema = z.object({
  activities: z.array(aiActivitySchema).min(1).max(60),
});
export type SectionActivitiesOutput = z.infer<typeof sectionActivitiesSchema>;
