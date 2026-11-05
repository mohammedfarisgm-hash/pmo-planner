import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * "This project was baselined N days ago."
 *
 * The browser tests run on a fixed clock. Since an earliest start that has passed is counted from today, a baseline made
 * through the page on that clock always starts today, so nothing is ever behind on the day it is made. Tests about a plan that
 * has fallen behind (overdue work, a low schedule performance, a re-plan) need a baseline that is older than the clock. This
 * moves everything a baseline wrote back by `days` calendar days, the way time passing would have left it: the project's start,
 * every activity's planned, early, late and baseline dates, and the baseline itself (its row is replaced, because the database
 * refuses an UPDATE of a baseline). Use a multiple of 7 so every weekday keeps its weekday. The finish date the project must
 * meet is left where it is: it is a promise, not a plan.
 */
const DAY_MS = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const shiftDate = <T extends Date | null>(d: T, days: number): T =>
  (d ? new Date(d.getTime() - days * DAY_MS) : d) as T;
const shiftIso = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);

/** The days of a baseline snapshot, moved. `requestedFinish` stays: it is the date the project must meet. */
export function shiftSnapshot(snapshot: unknown, days: number): unknown {
  const s = structuredClone(snapshot) as {
    window: { start: string; projectedFinish: string };
    activities: { start: string; finish: string }[];
    meetings: { dates: string[] }[];
  };
  s.window.start = shiftIso(s.window.start, days);
  s.window.projectedFinish = shiftIso(s.window.projectedFinish, days);
  for (const a of s.activities) {
    a.start = shiftIso(a.start, days);
    a.finish = shiftIso(a.finish, days);
  }
  for (const m of s.meetings) m.dates = m.dates.map((d) => (ISO.test(d) ? shiftIso(d, days) : d));
  return s;
}

export async function backdate(prisma: PrismaClient, projectId: string, days: number) {
  if (days % 7 !== 0)
    throw new Error("Move a baseline back by whole weeks, so no weekday changes.");
  await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUniqueOrThrow({ where: { id: projectId } });
    await tx.project.update({
      where: { id: projectId },
      data: { startDate: shiftDate(project.startDate, days) },
    });
    const acts = await tx.activity.findMany({ where: { projectId } });
    for (const a of acts)
      await tx.activity.update({
        where: { id: a.id },
        data: {
          plannedStart: shiftDate(a.plannedStart, days),
          plannedFinish: shiftDate(a.plannedFinish, days),
          earlyStart: shiftDate(a.earlyStart, days),
          earlyFinish: shiftDate(a.earlyFinish, days),
          lateStart: shiftDate(a.lateStart, days),
          lateFinish: shiftDate(a.lateFinish, days),
          baselineStart: shiftDate(a.baselineStart, days),
          baselineFinish: shiftDate(a.baselineFinish, days),
        },
      });
    const baselines = await tx.baseline.findMany({ where: { projectId } });
    await tx.baseline.deleteMany({ where: { projectId } });
    for (const b of baselines)
      await tx.baseline.create({
        data: {
          projectId,
          version: b.version,
          reason: b.reason,
          createdById: b.createdById,
          createdAt: shiftDate(b.createdAt, days),
          snapshot: shiftSnapshot(b.snapshot, days) as Prisma.InputJsonValue,
        },
      });
  });
}
