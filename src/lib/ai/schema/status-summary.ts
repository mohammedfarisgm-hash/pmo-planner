import { z } from "zod";

/**
 * Output schema for the statusSummary capability (the PowerPoint status deck's executive summary).
 * Same rules as the other capability schemas: `.nullable()` rather than `.optional()` (none are needed here),
 * no dates of the model's own.
 *
 * The model only PHRASES facts it is given: the headline, a short summary, highlights, next steps, and a plain
 * rewording of each decision fact (referred to by id). It does not add decisions or numbers: its text is
 * checked against the facts, and the decisions slide is built from the facts themselves.
 */
export const decisionPhrasingSchema = z.object({
  /** The `id` of one decision fact from the input. */
  id: z.number().int().min(0).max(100),
  /** The same decision in plain, courteous wording. Keep its reference and every number exactly. */
  text: z.string().min(5).max(280),
});

export const statusSummarySchema = z.object({
  /** One line a sponsor can read in five seconds. */
  headline: z.string().min(5).max(160),
  /** Two to four sentences. */
  executiveSummary: z.string().min(20).max(900),
  highlights: z.array(z.string().min(3).max(220)).min(2).max(5),
  nextSteps: z.array(z.string().min(3).max(220)).min(2).max(6),
  decisionPhrasings: z.array(decisionPhrasingSchema).max(30),
});
export type StatusSummaryOutput = z.infer<typeof statusSummarySchema>;
