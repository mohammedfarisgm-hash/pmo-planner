import { z } from "zod";

/**
 * Output schema for generateRACI. Activities and stakeholders are named by the short keys the
 * prompt gives the model ("a12", "s3"), never by database ids. One row per activity with a SINGLE
 * accountable field, so "exactly one Accountable" holds by construction; a stakeholder can appear
 * once per activity (the mapper enforces and repairs this).
 */
export const aiRaciRowSchema = z.object({
  /** Key of the activity from the context. */
  activity: z.string().min(1).max(40),
  /** Key of the ONE stakeholder who is accountable (answers for the result). */
  accountable: z.string().min(1).max(40),
  /** Keys of the stakeholders who do the work (at least one, and not the accountable one). */
  responsible: z.array(z.string().min(1).max(40)).min(1).max(5),
  consulted: z.array(z.string().min(1).max(40)).max(6),
  informed: z.array(z.string().min(1).max(40)).max(8),
});
export type AIRaciRow = z.infer<typeof aiRaciRowSchema>;

export const generateRaciSchema = z.object({
  rows: z.array(aiRaciRowSchema).min(1).max(300),
});
export type GenerateRaciOutput = z.infer<typeof generateRaciSchema>;
