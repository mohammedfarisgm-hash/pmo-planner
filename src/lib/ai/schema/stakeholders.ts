import { z } from "zod";
import { ATTITUDES, QUADRANTS } from "@/lib/stakeholders/model";

/**
 * Output schema for the suggestStakeholders capability. Same rules as the other
 * capability schemas: `.nullable()` instead of `.optional()`, no dates, and the
 * model never decides anything we compute ourselves: `suggestedQuadrant` is only a
 * suggestion, the stored quadrant is always recalculated from power and interest
 * with the organization's threshold.
 */
export const aiStakeholderSchema = z.object({
  /** The person, group or role ("CFO / Finance", "Venue operator"). Not a made-up personal name. */
  name: z.string().min(2).max(160),
  /** What they do on THIS project ("Approves the event budget"). */
  roleTitle: z.string().min(2).max(200),
  /** Exact role name from the organization's stakeholder library when drawn from it, else null. */
  libraryRole: z.string().min(1).max(160).nullable(),
  isExternal: z.boolean(),
  power: z.number().int().min(1).max(5),
  interest: z.number().int().min(1).max(5),
  attitude: z.enum(ATTITUDES),
  concerns: z.string().min(2).max(800),
  engagementStrategy: z.string().min(2).max(800),
  suggestedQuadrant: z.enum(QUADRANTS),
});
export type AIStakeholder = z.infer<typeof aiStakeholderSchema>;

export const suggestStakeholdersSchema = z.object({
  stakeholders: z.array(aiStakeholderSchema).min(3).max(25),
});
export type SuggestStakeholdersOutput = z.infer<typeof suggestStakeholdersSchema>;
