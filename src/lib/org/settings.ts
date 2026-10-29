import { z } from "zod";
import { CURRENCIES } from "@/lib/plan/project-types";

/** Power/interest score (1-5) at or above which a stakeholder counts as "high". */
export const DEFAULT_QUADRANT_THRESHOLD = 4;
export const MIN_QUADRANT_THRESHOLD = 2;
export const MAX_QUADRANT_THRESHOLD = 5;

export const orgSettingsSchema = z.object({
  name: z.string().trim().min(1).max(160),
  defaultCurrency: z.enum(CURRENCIES),
  quadrantThreshold: z.number().int().min(MIN_QUADRANT_THRESHOLD).max(MAX_QUADRANT_THRESHOLD),
  /** RAG thresholds on the Schedule Performance Index, as percentages (95 = SPI 0.95). Omit to keep. */
  ragAmberPct: z.number().int().min(1).max(150).optional(),
  ragRedPct: z.number().int().min(1).max(150).optional(),
  /** Lets the person who raised a change request also approve it (with a written justification). Omit to keep. */
  allowChangeSelfApproval: z.boolean().optional(),
});
export type OrgSettingsInput = z.infer<typeof orgSettingsSchema>;

export const MAX_LOGO_BYTES = 150_000;

const LOGO_PATTERN = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/** First bytes of each allowed type, so a renamed non-image is rejected. */
const MAGIC: Record<string, number[]> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47],
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/webp": [0x52, 0x49, 0x46, 0x46],
};

/**
 * Validates a logo data URL. Raster formats only (no SVG, which can carry
 * script), size-capped, and the bytes must match the declared type.
 * Returns an error message, or null when the logo is acceptable.
 */
export function logoDataUrlError(value: string): string | null {
  const m = LOGO_PATTERN.exec(value);
  if (!m) return "Logo must be a PNG, JPEG or WebP image.";
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length > MAX_LOGO_BYTES)
    return `Logo must be ${Math.round(MAX_LOGO_BYTES / 1000)} KB or smaller.`;
  const magic = MAGIC[m[1]];
  if (!magic.every((b, i) => bytes[i] === b)) return "File content does not match its image type.";
  return null;
}
