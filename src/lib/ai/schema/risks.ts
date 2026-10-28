import { z } from "zod";
import { RISK_CATEGORIES, RISK_STRATEGIES } from "@/lib/risks/model";

/**
 * Output schema for generateRisks: 2 to 4 risks per workstream. Workstreams and activities are named by
 * the short keys the prompt provides ("w2", "a14"), never by database ids. There is NO score field:
 * the score is always likelihood x impact, computed by our code.
 */
export const aiRiskSchema = z.object({
  /** Key of the workstream this risk belongs to. */
  workstream: z.string().min(1).max(40),
  title: z.string().min(3).max(200),
  description: z.string().min(5).max(1500),
  category: z.enum(RISK_CATEGORIES),
  /** The root cause or condition that makes the risk possible. */
  cause: z.string().max(800),
  likelihood: z.number().int().min(1).max(5),
  impact: z.number().int().min(1).max(5),
  strategy: z.enum(RISK_STRATEGIES),
  mitigationActions: z.string().min(5).max(1200),
  /** A ROLE, never a person's name. */
  ownerRole: z.string().max(120),
  /** The early warning sign that the risk is becoming real. */
  trigger: z.string().max(500),
  /** Keys of the activities this risk affects (up to 5). */
  activities: z.array(z.string().min(1).max(40)).max(5),
});
export type AIRisk = z.infer<typeof aiRiskSchema>;

export const generateRisksSchema = z.object({
  risks: z.array(aiRiskSchema).min(2).max(60),
});
export type GenerateRisksOutput = z.infer<typeof generateRisksSchema>;
