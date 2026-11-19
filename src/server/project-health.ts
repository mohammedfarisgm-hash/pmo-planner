import "server-only";
import { Prisma, type Project } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { todayDay } from "@/lib/clock";
import type { Actor } from "@/server/accounts";
import { prepare } from "@/server/schedule";
import { planFromRows } from "@/server/wizard";
import { progressFacts, toDay } from "@/server/tracking";
import {
  CalendarError,
  ScheduleError,
  computePlanSchedule,
  type Day,
  type PlanScheduleInput,
} from "@/lib/scheduler";
import { healthOf, trackedFromRows } from "@/lib/progress/health";
import type { Rag } from "@/lib/progress/metrics";

/**
 * Schedule health for many projects at once: the projects list's RAG badge.
 *
 * It is the SAME calculation as the project dashboard (`loadTracking`): the forecast comes from
 * `computePlanSchedule` with the baseline's frozen contingency and the recorded progress, and the
 * SPI and RAG come from `healthOf` (`src/lib/progress/health.ts`), which the dashboard uses too. What is
 * cheaper is the loading: a handful of queries for ALL the projects instead of the dashboard's full load
 * per project, and only the two small parts of a baseline the numbers need (not its whole snapshot).
 *
 * Nothing crosses an organization: every query is restricted to the actor's organization, and a project
 * row that is not theirs gets no entry.
 */

export interface ProjectHealth {
  rag: Rag;
  spi: number | null;
  reasons: string[];
}

type ProjectRow = Pick<
  Project,
  | "id"
  | "status"
  | "startDate"
  | "finishDate"
  | "eventStartDate"
  | "eventFinishDate"
  | "eventFlexible"
  | "noFixedDate"
  | "contingencyBeforeGoLive"
  | "bufferPct"
  | "scheduleBasis"
  | "calendarId"
>;

const bufferSchema = z.object({
  bufferBefore: z.record(z.string(), z.number()),
  tailBuffer: z.number(),
  contingencyDays: z.number().optional(),
});

const dayOrNull = (d: Date | null) => (d ? toDay(d) : null);

export async function loadProjectHealth(
  actor: Actor,
  projects: readonly ProjectRow[]
): Promise<Map<string, ProjectHealth | null>> {
  const out = new Map<string, ProjectHealth | null>();
  const tracked = projects.filter((p) => p.status === "BASELINED" || p.status === "EXECUTING");
  for (const p of projects) out.set(p.id, null);
  if (tracked.length === 0) return out;
  const ids = tracked.map((p) => p.id);
  const inOrg = { project: { organizationId: actor.organizationId } } as const;

  const [org, workstreams, activities, baselines, calendars, today] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { ragAmberPct: true, ragRedPct: true },
    }),
    prisma.workstream.findMany({
      where: { projectId: { in: ids }, ...inOrg },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
    prisma.activity.findMany({
      where: { projectId: { in: ids }, ...inOrg },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      include: { predecessors: true },
    }),
    // The latest baseline of each project: only its contingency and finish date, not the whole snapshot.
    prisma.$queryRaw<{ projectId: string; buffer: unknown; finish: string | null }[]>(Prisma.sql`
      SELECT DISTINCT ON (b."projectId") b."projectId",
             b."snapshot"->'buffer' AS buffer,
             b."snapshot"->'window'->>'projectedFinish' AS finish
      FROM "Baseline" b
      JOIN "Project" p ON p."id" = b."projectId"
      WHERE b."projectId" IN (${Prisma.join(ids)}) AND p."organizationId" = ${actor.organizationId}
      ORDER BY b."projectId", b."version" DESC`),
    prisma.calendar.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    Promise.resolve(todayDay()),
  ]);
  const holidays = calendars.length
    ? await prisma.holiday.findMany({
        where: {
          calendarId: { in: calendars.map((c) => c.id) },
          OR: [{ projectId: null }, { projectId: { in: ids } }],
        },
        select: { calendarId: true, projectId: true, date: true },
      })
    : [];

  const group = <T extends { projectId: string }>(rows: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.projectId, [...(m.get(r.projectId) ?? []), r]);
    return m;
  };
  const wsBy = group(workstreams);
  const actBy = group(activities);
  const baseBy = new Map(baselines.map((b) => [b.projectId, b]));

  for (const p of tracked) {
    const acts = actBy.get(p.id) ?? [];
    const base = baseBy.get(p.id);
    // No activities means the row is not this organization's (or the project is empty): nothing to show.
    if (!base || acts.length === 0 || !base.finish) continue;
    const buffer = bufferSchema.safeParse(base.buffer);
    if (!buffer.success) continue;
    const calendar = calendars.find((c) => c.id === p.calendarId) ?? calendars[0] ?? null;
    const holidayDays = calendar
      ? [
          ...new Set(
            holidays
              .filter(
                (h) =>
                  h.calendarId === calendar.id && (h.projectId === null || h.projectId === p.id)
              )
              .map((h) => toDay(h.date))
          ),
        ].sort()
      : [];
    const plan = planFromRows(wsBy.get(p.id) ?? [], acts);
    const prep = prepare({
      today,
      project: p,
      plan,
      calendar: calendar && {
        id: calendar.id,
        name: calendar.name,
        weekendDays: calendar.weekendDays,
      },
      holidayDays,
    });
    if (!prep.ok) continue;
    const input: PlanScheduleInput = {
      ...prep.input,
      frozenBuffer: buffer.data,
      progress: progressFacts(acts),
      today,
    };
    let current;
    try {
      current = computePlanSchedule(input);
    } catch (e) {
      if (e instanceof ScheduleError || e instanceof CalendarError) continue;
      throw e;
    }
    const tracked_ = trackedFromRows(
      acts.map((a) => ({
        id: a.id,
        wbsCode: a.wbsCode,
        name: a.name,
        parentId: a.parentId,
        workstreamId: a.workstreamId,
        isMilestone: a.isMilestone,
        isGate: a.isGate,
        status: a.status,
        percentComplete: a.percentComplete,
        plannedStart: dayOrNull(a.plannedStart),
        plannedFinish: dayOrNull(a.plannedFinish),
        baselineStart: dayOrNull(a.baselineStart),
        baselineFinish: dayOrNull(a.baselineFinish),
        assigneeId: a.assigneeId,
      })),
      current.schedule.byId
    );
    const fixed = !!p.eventStartDate && !!p.eventFinishDate;
    const h = healthOf({
      tracked: tracked_,
      calendar: input.calendar,
      today: today as Day,
      forecastFinish: current.projectedFinish,
      baselineFinish: base.finish,
      // A fixed event has no finish target to compare against.
      requestedFinish: fixed ? null : p.finishDate ? toDay(p.finishDate) : null,
      amberPct: org.ragAmberPct,
      redPct: org.ragRedPct,
      fixedEvent: fixed,
      eventAtRiskDays: fixed ? current.feasibility.preparationLateDays : 0,
      contingencyShort:
        fixed && current.feasibility.bareFits && !current.feasibility.fits
          ? {
              spareDays: current.feasibility.spareDays,
              neededDays: current.feasibility.contingencyDays,
              shortDays: current.feasibility.contingencyShortDays,
            }
          : null,
    });
    out.set(p.id, { rag: h.rag.rag, spi: h.ev.spi, reasons: h.rag.reasons });
  }
  return out;
}
