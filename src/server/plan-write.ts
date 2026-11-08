import "server-only";
import type { Prisma } from "@prisma/client";

/**
 * Bulk writes for `savePlan`. A plan of 1,000 activities used to cost one query per row (3,000+ queries in one
 * transaction, over 4 s on a busy machine); these write the whole plan in a handful of statements. Values travel as typed
 * arrays, never as text built into the SQL, and every statement is scoped to the project.
 */
export interface ActivityWrite {
  id: string;
  workstreamId: string;
  wbsCode: string;
  name: string;
  description: string | null;
  deliverable: string | null;
  processGroup: string;
  durationO: number | null;
  durationM: number | null;
  durationP: number | null;
  effortHours: number | null;
  ownerRole: string | null;
  isMilestone: boolean;
  isGate: boolean;
  order: number;
  /** `undefined` = leave the stored value alone (a payload that does not mention it). */
  eventDay?: number | null;
  finishBeforeEvent?: boolean;
  heldToLastEventDay?: boolean;
  /** A UTC-midnight day, `null` to remove the constraint, `undefined` to leave it alone. */
  startNoEarlierThan?: string | null;
}

/** Updates existing activities of ONE project in a single statement. */
export async function bulkUpdateActivities(
  tx: Prisma.TransactionClient,
  projectId: string,
  rows: readonly ActivityWrite[]
) {
  if (rows.length === 0) return;
  const col = <T>(f: (r: ActivityWrite) => T) => rows.map(f);
  const set = (f: (r: ActivityWrite) => unknown) => rows.map((r) => f(r) !== undefined);
  await tx.$executeRaw`
    UPDATE "Activity" AS a SET
      "workstreamId" = v.ws, "wbsCode" = v.wbs, "name" = v.nm, "description" = v.descr,
      "deliverable" = v.deliv, "processGroup" = v.pg::"ProcessGroup",
      "durationO" = v.d_o, "durationM" = v.d_m, "durationP" = v.d_p, "effortHours" = v.effort,
      "ownerRole" = v.owner, "isMilestone" = v.ms, "isGate" = v.gate, "order" = v.ord,
      "eventDay" = CASE WHEN v.ed_set THEN v.ed ELSE a."eventDay" END,
      "finishBeforeEvent" = CASE WHEN v.fbe_set THEN v.fbe ELSE a."finishBeforeEvent" END,
      "heldToLastEventDay" = CASE WHEN v.hle_set THEN v.hle ELSE a."heldToLastEventDay" END,
      "startNoEarlierThan" = CASE WHEN v.sne_set THEN v.sne ELSE a."startNoEarlierThan" END,
      "updatedAt" = now()
    FROM (
      SELECT
        unnest(${col((r) => r.id)}::text[]) AS id,
        unnest(${col((r) => r.workstreamId)}::text[]) AS ws,
        unnest(${col((r) => r.wbsCode)}::text[]) AS wbs,
        unnest(${col((r) => r.name)}::text[]) AS nm,
        unnest(${col((r) => r.description)}::text[]) AS descr,
        unnest(${col((r) => r.deliverable)}::text[]) AS deliv,
        unnest(${col((r) => r.processGroup)}::text[]) AS pg,
        unnest(${col((r) => r.durationO)}::numeric[]) AS d_o,
        unnest(${col((r) => r.durationM)}::numeric[]) AS d_m,
        unnest(${col((r) => r.durationP)}::numeric[]) AS d_p,
        unnest(${col((r) => r.effortHours)}::numeric[]) AS effort,
        unnest(${col((r) => r.ownerRole)}::text[]) AS owner,
        unnest(${col((r) => r.isMilestone)}::boolean[]) AS ms,
        unnest(${col((r) => r.isGate)}::boolean[]) AS gate,
        unnest(${col((r) => r.order)}::int[]) AS ord,
        unnest(${set((r) => r.eventDay)}::boolean[]) AS ed_set,
        unnest(${col((r) => r.eventDay ?? null)}::int[]) AS ed,
        unnest(${set((r) => r.finishBeforeEvent)}::boolean[]) AS fbe_set,
        unnest(${col((r) => r.finishBeforeEvent ?? false)}::boolean[]) AS fbe,
        unnest(${set((r) => r.heldToLastEventDay)}::boolean[]) AS hle_set,
        unnest(${col((r) => r.heldToLastEventDay ?? false)}::boolean[]) AS hle,
        unnest(${set((r) => r.startNoEarlierThan)}::boolean[]) AS sne_set,
        unnest(${col((r) => r.startNoEarlierThan ?? null)}::text[])::timestamp AS sne
    ) AS v
    WHERE a.id = v.id AND a."projectId" = ${projectId}`;
}

/** Sets the parent of many activities of ONE project in a single statement. */
export async function bulkSetParents(
  tx: Prisma.TransactionClient,
  projectId: string,
  links: readonly { id: string; parentId: string }[]
) {
  if (links.length === 0) return;
  await tx.$executeRaw`
    UPDATE "Activity" AS a SET "parentId" = v.pid, "updatedAt" = now()
    FROM (
      SELECT unnest(${links.map((l) => l.id)}::text[]) AS id,
             unnest(${links.map((l) => l.parentId)}::text[]) AS pid
    ) AS v
    WHERE a.id = v.id AND a."projectId" = ${projectId}`;
}
