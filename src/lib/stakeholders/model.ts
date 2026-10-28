import { z } from "zod";

/**
 * Stakeholder model, pure and shared by the editor, the grid, the server and the
 * AI mapping. No dates, no database, no AI in here.
 *
 * The quadrant is NEVER taken from the AI or the client: it is derived from
 * power and interest and the organization's threshold (`quadrantFor`).
 */

export const ATTITUDES = ["SUPPORTER", "NEUTRAL", "RESISTANT"] as const;
export type Attitude = (typeof ATTITUDES)[number];

export const QUADRANTS = ["MANAGE_CLOSELY", "KEEP_SATISFIED", "KEEP_INFORMED", "MONITOR"] as const;
export type Quadrant = (typeof QUADRANTS)[number];

export const QUADRANT_LABELS: Record<Quadrant, string> = {
  MANAGE_CLOSELY: "Manage closely",
  KEEP_SATISFIED: "Keep satisfied",
  KEEP_INFORMED: "Keep informed",
  MONITOR: "Monitor",
};

export const QUADRANT_HINTS: Record<Quadrant, string> = {
  MANAGE_CLOSELY: "High power, high interest",
  KEEP_SATISFIED: "High power, lower interest",
  KEEP_INFORMED: "Lower power, high interest",
  MONITOR: "Lower power, lower interest",
};

export const ATTITUDE_LABELS: Record<Attitude, string> = {
  SUPPORTER: "Supporter",
  NEUTRAL: "Neutral",
  RESISTANT: "Resistant",
};

export const MIN_SCORE = 1;
export const MAX_SCORE = 5;
/** Org default for what counts as "high" on the 1-5 scale (an Org Admin setting overrides it). */
export const DEFAULT_THRESHOLD = 4;

/** A power or interest score: an integer from 1 to 5. */
export const scoreSchema = z.number().int().min(MIN_SCORE).max(MAX_SCORE);

export const isHigh = (score: number, threshold: number) => score >= threshold;

/**
 * Power/interest grid placement. "High" means at or above the threshold
 * (the org setting; 4 by default).
 */
export function quadrantFor(power: number, interest: number, threshold: number): Quadrant {
  const highPower = isHigh(power, threshold);
  const highInterest = isHigh(interest, threshold);
  if (highPower) return highInterest ? "MANAGE_CLOSELY" : "KEEP_SATISFIED";
  return highInterest ? "KEEP_INFORMED" : "MONITOR";
}

/** Which side of each axis a quadrant is on. */
export function quadrantSides(q: Quadrant): { highPower: boolean; highInterest: boolean } {
  return {
    highPower: q === "MANAGE_CLOSELY" || q === "KEEP_SATISFIED",
    highInterest: q === "MANAGE_CLOSELY" || q === "KEEP_INFORMED",
  };
}

/**
 * Moves a stakeholder into `target` with the smallest change to their scores.
 * An axis that is already on the right side is left alone; one that is not is
 * set to the nearest value on the right side (the threshold for "high",
 * threshold - 1 for "low"). Used by the draggable grid and its keyboard path.
 */
export function placeInQuadrant(
  scores: { power: number; interest: number },
  target: Quadrant,
  threshold: number
): { power: number; interest: number } {
  const { highPower, highInterest } = quadrantSides(target);
  const axis = (value: number, wantHigh: boolean) => {
    if (wantHigh) return isHigh(value, threshold) ? value : threshold;
    return isHigh(value, threshold) ? Math.max(MIN_SCORE, threshold - 1) : value;
  };
  return { power: axis(scores.power, highPower), interest: axis(scores.interest, highInterest) };
}

// ---------------------------------------------------------------------------
// Register rows
// ---------------------------------------------------------------------------

/** A stakeholder as the editor and the server exchange it. `id` starting with "new-" is not saved yet. */
export const stakeholderRowSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1, "Give the stakeholder a name").max(160),
  roleTitle: z.string().trim().max(200),
  isExternal: z.boolean(),
  power: scoreSchema,
  interest: scoreSchema,
  attitude: z.enum(ATTITUDES),
  concerns: z.string().trim().max(2000),
  engagementStrategy: z.string().trim().max(2000),
  linkedUserId: z.string().min(1).max(100).nullable(),
  contactEmail: z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === "" || z.email().safeParse(v).success, "Not a valid email address")
    .nullable(),
});
export type StakeholderRowInput = z.infer<typeof stakeholderRowSchema>;

/** A row plus its derived quadrant, as shown to the user. */
export interface StakeholderRow extends StakeholderRowInput {
  quadrant: Quadrant;
}

export const MAX_STAKEHOLDERS = 60;

export const stakeholderListSchema = z
  .array(stakeholderRowSchema)
  .max(MAX_STAKEHOLDERS, `At most ${MAX_STAKEHOLDERS} stakeholders per project`);

export function withQuadrant(row: StakeholderRowInput, threshold: number): StakeholderRow {
  return { ...row, quadrant: quadrantFor(row.power, row.interest, threshold) };
}

export const newStakeholderId = () => `new-${Math.random().toString(36).slice(2, 10)}`;
export const isNewStakeholderId = (id: string) => id.startsWith("new-");

/** Lowercase letters and digits only, "&" read as "and": the key for spotting the same role twice. */
export function roleKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Problems that make a list unsavable. Returned together so the UI can show them all. */
export function validateRegister(rows: StakeholderRowInput[]): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const r of rows) {
    if (ids.has(r.id)) issues.push(`Duplicate stakeholder id ${r.id}`);
    ids.add(r.id);
  }
  // One person may hold several stakeholder roles, so linking the same user twice is allowed.
  return issues;
}
