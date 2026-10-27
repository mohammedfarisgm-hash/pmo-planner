import type { AuditAction, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

/** Keys whose values must never be written to the audit log. */
const SECRET_KEY_PATTERN =
  /(password|passwordhash|secret|token|apikey|api_key|accesskey|credentials|authorization)/i;

export const REDACTED = "[REDACTED]";

/**
 * Deep-clones a value for the audit log, replacing the value of any key that
 * looks like a secret. AI provider keys (encryptedCredentials, apiKey, ...)
 * therefore never reach AuditLog.before/after.
 */
export function redactSecrets<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v)) as unknown as T;
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY_PATTERN.test(k) && v != null ? REDACTED : redactSecrets(v);
    }
    return out as T;
  }
  return value;
}

export interface AuditEntry {
  organizationId: string;
  userId?: string | null;
  entityType: string;
  entityId: string;
  action: AuditAction;
  before?: unknown;
  after?: unknown;
}

function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(JSON.stringify(redactSecrets(value))) as Prisma.InputJsonValue;
}

/** Writes one audit row. Prefer passing a transaction client as `db`. */
export async function writeAudit(
  entry: AuditEntry,
  db: Pick<typeof prisma, "auditLog"> = prisma
): Promise<void> {
  await db.auditLog.create({
    data: {
      organizationId: entry.organizationId,
      userId: entry.userId ?? null,
      entityType: entry.entityType,
      entityId: entry.entityId,
      action: entry.action,
      before: toJson(entry.before),
      after: toJson(entry.after),
    },
  });
}
