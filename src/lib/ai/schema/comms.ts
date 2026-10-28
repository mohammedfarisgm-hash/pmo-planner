import { z } from "zod";
import { COMM_FREQUENCIES } from "@/lib/comms/model";

/**
 * Output schema for generateCommPlan. Stakeholders are named by the short keys the prompt provides
 * ("s3"); `stakeholder` is null for a group that is not one stakeholder (for example the project
 * team). The model chooses a frequency from a fixed list and says whether it is a recurring MEETING;
 * the dates of those meetings are calculated by our scheduler, never by the model.
 */
export const aiCommItemSchema = z.object({
  stakeholder: z.string().min(1).max(40).nullable(),
  /** Who it is for, in words ("CFO / Finance", "Project team"). */
  audience: z.string().min(1).max(160),
  information: z.string().min(3).max(800),
  /** For example "Status report", "Steering meeting", "Newsletter". */
  format: z.string().min(2).max(120),
  frequency: z.enum(COMM_FREQUENCIES),
  channel: z.string().min(2).max(120),
  /** A ROLE, never a person's name. */
  ownerRole: z.string().min(2).max(120),
  /** True for a standing meeting that repeats (daily, weekly, bi-weekly or monthly). */
  recurringMeeting: z.boolean(),
});
export type AICommItem = z.infer<typeof aiCommItemSchema>;

export const generateCommPlanSchema = z.object({
  items: z.array(aiCommItemSchema).min(2).max(60),
});
export type GenerateCommPlanOutput = z.infer<typeof generateCommPlanSchema>;
