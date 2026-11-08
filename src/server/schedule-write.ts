import "server-only";
import type { Prisma } from "@prisma/client";
import type { ScheduleResult } from "@/lib/scheduler";

/** Writes a schedule's dates on the activities. Never touches a baseline field. */
export async function writePlanned(
  tx: Prisma.TransactionClient,
  ids: readonly string[],
  schedule: ScheduleResult
) {
  // ONE statement for the whole schedule (it was one query per activity: 1,000 activities took over 2 s inside a transaction).
  // The values travel as typed arrays, never as text built into the SQL.
  const rows = ids.flatMap((id) => {
    const s = schedule.byId[id];
    return s ? [{ id, s }] : [];
  });
  if (rows.length === 0) return;
  await tx.$executeRaw`
    UPDATE "Activity" AS a SET
      "plannedStart" = v.ps, "plannedFinish" = v.pf,
      "earlyStart" = v.ps, "earlyFinish" = v.pf,
      "lateStart" = v.ls, "lateFinish" = v.lf,
      "totalFloat" = v.tf, "isCritical" = v.crit,
      "updatedAt" = now()
    FROM (
      SELECT
        unnest(${rows.map((r) => r.id)}::text[]) AS id,
        unnest(${rows.map((r) => r.s.start)}::text[])::timestamp AS ps,
        unnest(${rows.map((r) => r.s.finish)}::text[])::timestamp AS pf,
        unnest(${rows.map((r) => r.s.lateStart)}::text[])::timestamp AS ls,
        unnest(${rows.map((r) => r.s.lateFinish)}::text[])::timestamp AS lf,
        unnest(${rows.map((r) => r.s.totalFloat)}::int[]) AS tf,
        unnest(${rows.map((r) => r.s.isCritical)}::boolean[]) AS crit
    ) AS v
    WHERE a.id = v.id`;
}
