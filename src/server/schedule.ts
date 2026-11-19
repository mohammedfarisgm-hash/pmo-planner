import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import {
  assertProjectPermission,
  ForbiddenError,
  hasProjectPermission,
} from "@/lib/auth/permissions";
import { loadProjectAccess } from "@/server/projects";
import { loadEditable, loadPlan, savePlan } from "@/server/wizard";
import { writePlanned } from "@/server/schedule-write";
import { alignGateRaci } from "@/server/gate-raci";
import type { Actor } from "@/server/accounts";
import { todayDay } from "@/lib/clock";
import { renumber } from "@/lib/plan/ops";
import { GATE_KEYS, isLevelOfEffort } from "@/lib/plan/standard";
import { isEventProjectType } from "@/lib/plan/project-types";
import {
  MAX_EVENT_DAYS,
  executeDayName,
  goLiveDayName,
  syncExecutionActivities,
} from "@/lib/plan/execution";
import type { Plan } from "@/lib/plan/types";
import { roleKey } from "@/lib/stakeholders/model";
import {
  CalendarError,
  ScheduleError,
  addCalendarDays,
  calendarDaysBetween,
  applyChanges,
  applyEvent,
  buildOptions,
  eventStatus,
  preparationLateness,
  deriveEvent,
  effectiveStart,
  eventDays,
  latestSafeStarts,
  type LatestSafeStarts,
  type SafeStartInfo,
  createCalendar,
  detectConflicts,
  diffSchedules,
  fitToWindow,
  isValidDay,
  type Day,
  type DurationBasis,
  type EventDates,
  type EventView,
  type FeasibilityOption,
  type FitInput,
  type FitResult,
  type GateView,
  type OptionChange,
  type PreviousDates,
  type SchedActivity,
  type ScheduleRow,
  type ScheduleView,
  type TimelineView,
} from "@/lib/scheduler";

/**
 * Wizard Steps 5 (timeline) and 6 (schedule).
 *
 * The scheduler (`src/lib/scheduler`) is pure. This module is the only place that connects it to
 * the database: it loads the plan, the project's calendar and holidays, runs the engine, and
 * (on an explicit save) stores the resulting dates on the activities. Rules, as everywhere:
 *  - every id in a payload is untrusted and checked against THIS project / organization;
 *  - writes need edit rights and a DRAFT or PLANNING project (`loadEditable`);
 *  - feasibility options are RE-COMPUTED here from the stored plan before anything is applied,
 *    so a client can only ever choose among options (or change keys) the engine itself produced;
 *  - the AI never touches dates: they all come from the engine.
 */

export class TimelineValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimelineValidationError";
  }
}

const toDate = (day: Day) => new Date(`${day}T00:00:00.000Z`);
const toDay = (d: Date): Day => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------------------------------------
// Step 5: timeline
// ---------------------------------------------------------------------------------------------

const dayField = z.string().refine(isValidDay, "Use a real date (YYYY-MM-DD)");

/**
 * The timeline asks for three dates: the EARLIEST START of work on the project, and the START and FINISH of the
 * event itself (or the go-live / delivery period). The project's own finish is not typed in: it follows from the
 * plan and the event. `finishDate` is only for a project that has no event dates (the older way).
 */
export const timelineSchema = z
  .object({
    startDate: dayField.nullable(),
    eventStartDate: dayField.nullable().optional(),
    eventFinishDate: dayField.nullable().optional(),
    /** The event date may move: "move it later" is offered as a way out. Off by default. */
    eventFlexible: z.boolean().optional(),
    /** No fixed date: schedule forward from the earliest start and calculate the finish. */
    noFixedDate: z.boolean().optional(),
    finishDate: dayField.nullable().optional(),
    calendarId: z.string().min(1).max(100).nullable(),
    bufferPct: z
      .number()
      .min(0, "The buffer cannot be negative")
      .max(50, "The buffer is limited to 50%"),
    basis: z.enum(["MOST_LIKELY", "PERT"]),
    /**
     * Where a project with a fixed date holds its contingency: true = the whole of it before Go-Live Approval, false =
     * shared out in front of the approval gates. Left out = the project keeps the rule it has. Like everything on this
     * step it can only be changed before the first baseline (`loadEditable`).
     */
    contingencyBeforeGoLive: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    const add = (message: string, path: string) =>
      ctx.addIssue({ code: "custom", message, path: [path] });
    if (v.noFixedDate) return; // the event dates, if any, are ignored and cleared
    if (!!v.eventStartDate !== !!v.eventFinishDate)
      add(
        "Give both the event start and the event finish, or neither",
        v.eventStartDate ? "eventFinishDate" : "eventStartDate"
      );
    if (v.eventStartDate && v.eventFinishDate && v.eventFinishDate < v.eventStartDate)
      add("The event cannot finish before it starts", "eventFinishDate");
    if (
      v.eventStartDate &&
      v.eventFinishDate &&
      v.eventFinishDate >= v.eventStartDate &&
      isValidDay(v.eventStartDate) &&
      isValidDay(v.eventFinishDate) &&
      calendarDaysBetween(v.eventStartDate, v.eventFinishDate) + 1 > MAX_EVENT_DAYS
    )
      add(`The event can run at most ${MAX_EVENT_DAYS} days`, "eventFinishDate");
    if (v.startDate && v.eventStartDate && v.eventStartDate < v.startDate)
      add("The event cannot start before the earliest day you can start working", "eventStartDate");
    if (!v.eventStartDate && v.startDate && v.finishDate && v.finishDate < v.startDate)
      add("The finish date must be on or after the start date", "finishDate");
  });
export type TimelineInput = z.infer<typeof timelineSchema>;

const MAX_PROJECT_BLACKOUTS = 100;

function editableState(status: string) {
  return status === "DRAFT" || status === "PLANNING";
}

export async function loadTimeline(actor: Actor, projectId: string): Promise<TimelineView> {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const [calendars, blackouts] = await Promise.all([
    prisma.calendar.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { holidays: { where: { projectId: null }, orderBy: { date: "asc" } } },
    }),
    prisma.holiday.findMany({ where: { projectId: project.id }, orderBy: { date: "asc" } }),
  ]);
  return {
    startDate: project.startDate ? toDay(project.startDate) : null,
    eventStartDate: project.eventStartDate ? toDay(project.eventStartDate) : null,
    eventFinishDate: project.eventFinishDate ? toDay(project.eventFinishDate) : null,
    eventFlexible: project.eventFlexible,
    noFixedDate: project.noFixedDate,
    projectType: project.type,
    finishDate: project.finishDate ? toDay(project.finishDate) : null,
    calendarId: project.calendarId ?? calendars[0]?.id ?? null,
    bufferPct: Number(project.bufferPct),
    contingencyBeforeGoLive: project.contingencyBeforeGoLive,
    basis: project.scheduleBasis,
    calendars: calendars.map((c) => ({
      id: c.id,
      name: c.name,
      weekendDays: c.weekendDays,
      holidays: c.holidays.map((h) => ({
        id: h.id,
        date: toDay(h.date),
        name: h.name,
        isBlackout: h.isBlackout,
      })),
    })),
    projectBlackouts: blackouts.map((b) => ({ id: b.id, date: toDay(b.date), name: b.name })),
    today: todayDay(),
    canEdit: hasProjectPermission(ctx, "project:edit") && editableState(project.status),
  };
}

export async function saveTimeline(actor: Actor, projectId: string, input: unknown) {
  const project = await loadEditable(actor, projectId);
  const parsed = timelineSchema.safeParse(input);
  if (!parsed.success)
    throw new TimelineValidationError(parsed.error.issues[0]?.message ?? "Invalid timeline");
  const t = parsed.data;
  if (t.calendarId) {
    // A foreign and a missing calendar look the same.
    const cal = await prisma.calendar.findFirst({
      where: { id: t.calendarId, organizationId: actor.organizationId },
      select: { id: true },
    });
    if (!cal) throw new ForbiddenError("Calendar not found");
  }
  const before = {
    startDate: project.startDate ? toDay(project.startDate) : null,
    eventStartDate: project.eventStartDate ? toDay(project.eventStartDate) : null,
    eventFinishDate: project.eventFinishDate ? toDay(project.eventFinishDate) : null,
    eventFlexible: project.eventFlexible,
    noFixedDate: project.noFixedDate,
    finishDate: project.finishDate ? toDay(project.finishDate) : null,
    calendarId: project.calendarId,
    bufferPct: Number(project.bufferPct),
    basis: project.scheduleBasis,
    contingencyBeforeGoLive: project.contingencyBeforeGoLive,
  };
  // The contingency rule is the project's own unless this save chooses one.
  const beforeGoLive = t.contingencyBeforeGoLive ?? project.contingencyBeforeGoLive;
  // "No fixed date" has no event: its dates are cleared. With an event the finish is worked out from the plan.
  const noFixed = !!t.noFixedDate;
  const evStart = noFixed ? null : (t.eventStartDate ?? null);
  const evFinish = noFixed ? null : (t.eventFinishDate ?? null);
  await prisma.$transaction(async (tx) => {
    await tx.project.update({
      where: { id: project.id },
      data: {
        startDate: t.startDate ? toDate(t.startDate) : null,
        eventStartDate: evStart ? toDate(evStart) : null,
        eventFinishDate: evFinish ? toDate(evFinish) : null,
        eventFlexible: !!t.eventFlexible,
        noFixedDate: noFixed,
        // The finish is worked out from the plan (and written when the baseline is set), unless the project
        // is an older one with only a finish date.
        finishDate: evStart || noFixed ? null : t.finishDate ? toDate(t.finishDate) : null,
        calendarId: t.calendarId,
        bufferPct: t.bufferPct,
        scheduleBasis: t.basis,
        contingencyBeforeGoLive: beforeGoLive,
      },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ProjectTimeline",
        entityId: project.id,
        action: "UPDATE",
        before,
        // The rule as it is after this save, chosen here or kept: the audit row always says which one applies.
        after: { ...t, contingencyBeforeGoLive: beforeGoLive },
      },
      tx
    );
  });
  await syncEventActivities(actor, project.id);
}

/**
 * Keeps the plan's execution activities ("Execute Day N", one per event day) in line with the event: added when the
 * plan has no delivery work after Go-Live Approval, one for each day the event runs, removed when the event goes
 * away. Delivery work the user wrote is never touched. The plan is saved through `savePlan`, so every plan check
 * (standard items, cycles, ownership) still applies.
 */
export async function syncEventActivities(actor: Actor, projectId: string): Promise<void> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, organizationId: actor.organizationId },
    select: { type: true, eventStartDate: true, eventFinishDate: true },
  });
  if (!project) throw new ForbiddenError("Project not found");
  const plan = await loadPlan(actor, projectId);
  if (plan.activities.length === 0) return;
  // Without event dates (no fixed date, or an older project) the plan's own execution days are only recognised and
  // kept consecutive: there is no event length to follow.
  const days =
    project.eventStartDate && project.eventFinishDate
      ? eventDays({ start: toDay(project.eventStartDate), finish: toDay(project.eventFinishDate) })
          .length
      : null;
  const name = isEventProjectType(project.type) ? executeDayName : goLiveDayName;
  const synced = syncExecutionActivities(plan, days, days === 1 ? name : executeDayName);
  if (synced.plan === plan) return;
  await savePlan(actor, projectId, synced.plan, { trustEventDays: true });
}

export async function addProjectBlackout(
  actor: Actor,
  projectId: string,
  input: { date: string; name: string }
) {
  const project = await loadEditable(actor, projectId);
  const parsed = z
    .object({ date: dayField, name: z.string().trim().min(1, "Name the blackout").max(120) })
    .safeParse(input);
  if (!parsed.success)
    throw new TimelineValidationError(parsed.error.issues[0]?.message ?? "Invalid blackout");
  const { date, name } = parsed.data;
  const calendarId =
    project.calendarId ??
    (
      await prisma.calendar.findFirst({
        where: { organizationId: actor.organizationId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true },
      })
    )?.id;
  if (!calendarId) throw new TimelineValidationError("The organization has no calendar yet");
  const [count, dup] = await Promise.all([
    prisma.holiday.count({ where: { projectId: project.id } }),
    prisma.holiday.findFirst({ where: { projectId: project.id, date: toDate(date) } }),
  ]);
  if (count >= MAX_PROJECT_BLACKOUTS)
    throw new TimelineValidationError(
      `At most ${MAX_PROJECT_BLACKOUTS} blackout dates per project`
    );
  if (dup) throw new TimelineValidationError("That date is already a blackout for this project");
  await prisma.$transaction(async (tx) => {
    const row = await tx.holiday.create({
      data: { calendarId, projectId: project.id, name, date: toDate(date), isBlackout: true },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ProjectBlackout",
        entityId: row.id,
        action: "CREATE",
        after: { projectId: project.id, date, name },
      },
      tx
    );
  });
}

export async function removeProjectBlackout(actor: Actor, projectId: string, holidayId: string) {
  const project = await loadEditable(actor, projectId);
  // Only THIS project's own blackouts: an organization-wide holiday is the Org Admin's to change.
  const row = await prisma.holiday.findFirst({ where: { id: holidayId, projectId: project.id } });
  if (!row) throw new ForbiddenError("Blackout not found");
  await prisma.$transaction(async (tx) => {
    await tx.holiday.delete({ where: { id: row.id } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "ProjectBlackout",
        entityId: row.id,
        action: "DELETE",
        before: { projectId: project.id, date: toDay(row.date), name: row.name },
      },
      tx
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Step 6: schedule
// ---------------------------------------------------------------------------------------------

/** The approver suggested for a gate: the stakeholder named like its owner role, else the sponsor. */
export function suggestApprover(
  ownerRole: string,
  stakeholders: readonly { id: string; name: string }[]
): string | null {
  const byName = (n: string) =>
    stakeholders.find((s) => roleKey(s.name) === roleKey(n))?.id ?? null;
  return (ownerRole.trim() ? byName(ownerRole) : null) ?? byName("Project Sponsor");
}

export interface Context {
  /** Today (`todayDay()`): work that has not begun cannot start before it. */
  today: Day;
  project: Awaited<ReturnType<typeof loadProjectAccess>>["project"];
  canEdit: boolean;
  plan: Plan;
  calendar: { id: string; name: string; weekendDays: number[] } | null;
  holidayDays: Day[];
  stakeholders: { id: string; name: string; roleTitle: string }[];
  stored: Map<string, { previous: PreviousDates | null; approverStakeholderId: string | null }>;
}

export async function loadContext(actor: Actor, projectId: string): Promise<Context> {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:view");
  const [plan, calendars, stakeholders, stored] = await Promise.all([
    loadPlan(actor, projectId),
    prisma.calendar.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    prisma.stakeholder.findMany({
      where: { projectId: project.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, name: true, roleTitle: true },
    }),
    prisma.activity.findMany({
      where: { projectId: project.id },
      select: {
        id: true,
        plannedStart: true,
        plannedFinish: true,
        isCritical: true,
        approverStakeholderId: true,
      },
    }),
  ]);
  const calendar = calendars.find((c) => c.id === project.calendarId) ?? calendars[0] ?? null;
  const holidays = calendar
    ? await prisma.holiday.findMany({
        where: { calendarId: calendar.id, OR: [{ projectId: null }, { projectId: project.id }] },
        select: { date: true },
      })
    : [];
  return {
    today: todayDay(),
    project,
    canEdit: hasProjectPermission(ctx, "project:edit") && editableState(project.status),
    plan,
    calendar: calendar && {
      id: calendar.id,
      name: calendar.name,
      weekendDays: calendar.weekendDays,
    },
    holidayDays: [...new Set(holidays.map((h) => toDay(h.date)))].sort(),
    stakeholders,
    stored: new Map(
      stored.map((s) => [
        s.id,
        {
          previous:
            s.plannedStart && s.plannedFinish
              ? {
                  start: toDay(s.plannedStart),
                  finish: toDay(s.plannedFinish),
                  isCritical: s.isCritical,
                }
              : null,
          approverStakeholderId: s.approverStakeholderId,
        },
      ])
    ),
  };
}

/** The event as the scheduler uses it. */
export interface EventContext extends EventDates {
  goLiveId: string | null;
}

export type Prepared =
  | {
      ok: true;
      input: FitInput;
      event: EventContext | null;
      /** The event date may move (a way out when the plan is too late). */
      flexible: boolean;
      /** There is no date to meet: the finish is calculated from the earliest start. */
      noFixedDate: boolean;
      /** `event` was worked out from the plan's execution days (nobody gave event dates), not entered. */
      derivedEvent: boolean;
    }
  | { ok: false; reason: string };

/** Projects whose first baseline is set: their finish is frozen, not worked out again. */
const FROZEN_STATUSES = new Set(["BASELINED", "EXECUTING", "CLOSED"]);

export type PrepareInput = {
  /** Today: an earliest start that has passed is counted from today (see `effectiveStart`). */
  today: Day;
  /** Keep the earliest start as it is even before the first baseline (change control works on a plan with progress). */
  keepStart?: boolean;
  project: Pick<
    Context["project"],
    | "status"
    | "startDate"
    | "finishDate"
    | "eventStartDate"
    | "eventFinishDate"
    | "eventFlexible"
    | "noFixedDate"
    | "bufferPct"
    | "scheduleBasis"
    | "contingencyBeforeGoLive"
  >;
  plan: Plan;
  calendar: Context["calendar"];
  holidayDays: Context["holidayDays"];
};

export function prepare(c: PrepareInput): Prepared {
  const { project, plan } = c;
  const hasEvent = !!project.eventStartDate && !!project.eventFinishDate;
  const noFixed = project.noFixedDate && !hasEvent;
  if (!project.startDate || (!hasEvent && !noFixed && !project.finishDate))
    return {
      ok: false,
      reason: "Set the earliest start and the event dates in the timeline step first.",
    };
  if (plan.activities.length === 0)
    return {
      ok: false,
      reason: "The plan has no activities yet. Generate the work breakdown first.",
    };
  if (!c.calendar) return { ok: false, reason: "The organization has no working calendar." };
  try {
    const calendar = createCalendar({
      weekendDays: c.calendar.weekendDays,
      holidays: c.holidayDays,
    });
    const activities: SchedActivity[] = plan.activities.map((a) => ({
      id: a.id,
      parentId: a.parentId,
      name: a.name,
      wbsCode: a.wbsCode,
      workstreamId: a.workstreamId,
      durationO: a.durationO,
      durationM: a.durationM,
      durationP: a.durationP,
      isMilestone: a.isMilestone,
      isGate: a.isGate,
      protected: !!a.standardKey,
      closing: a.processGroup === "CLOSING",
      // Change control and status reporting run until the project is closed.
      spanTo: isLevelOfEffort(a)
        ? (plan.activities.find((x) => x.standardKey === GATE_KEYS.closure)?.id ?? null)
        : null,
      startNoEarlierThan: a.startNoEarlierThan ?? null,
      eventDay: a.eventDay ?? null,
      finishBeforeEvent: !!a.finishBeforeEvent,
      heldToLastEventDay: !!a.heldToLastEventDay,
      dependencies: a.dependencies.map((d) => ({ ...d })),
    }));
    const startDay = effectiveStart(toDay(project.startDate), c.today, {
      frozen: FROZEN_STATUSES.has(project.status) || !!c.keepStart,
    });
    const basis = project.scheduleBasis as DurationBasis;
    const goLiveId = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)?.id ?? null;
    if (noFixed || !hasEvent) {
      // No event dates. If the plan has execution days they still fall on consecutive days: the earliest block they can
      // occupy (never split by a weekend), worked out from the plan.
      const common = { calendar, startDay, bufferPct: Number(project.bufferPct), basis };
      const derived = deriveEvent({ activities, goLiveId, ...common });
      const event: EventContext | null = derived && { ...derived, goLiveId };
      const placed = event
        ? applyEvent({ activities, goLiveId, calendar, startDay, basis, event }).activities
        : activities;
      let finishDay: Day;
      if (noFixed) {
        // Nothing to be ready for: schedule forward from the earliest start and let the plan decide the finish.
        // Once the first baseline is set that finish is frozen (written on the project).
        finishDay =
          FROZEN_STATUSES.has(project.status) && project.finishDate
            ? toDay(project.finishDate)
            : fitToWindow({
                ...common,
                activities: placed,
                finishDay: addCalendarDays(startDay, 3650),
              }).feasibility.projectedFinish;
      } else finishDay = toDay(project.finishDate!);
      return {
        ok: true,
        event,
        derivedEvent: !!event,
        flexible: false,
        noFixedDate: noFixed,
        input: {
          ...common,
          activities: placed,
          finishDay,
          noPreparationCount: true,
          earliestPossibleStart: c.today,
        },
      };
    }
    // The event holds the delivery work back; the finish is where the plan ends when the preparation is ready
    // on time. Once the first baseline is set that finish is frozen (written on the project).
    const event: EventContext = {
      start: toDay(project.eventStartDate!),
      finish: toDay(project.eventFinishDate!),
      goLiveId: plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)?.id ?? null,
    };
    const applied = applyEvent({
      // A project planned with "contingency before Go-Live Approval" (every project made since that rule): the gate is
      // marked, and the scheduler holds the whole contingency in front of it. A project that existed before is not marked.
      activities: project.contingencyBeforeGoLive
        ? activities.map((a) => (a.id === event.goLiveId ? { ...a, holdsContingency: true } : a))
        : activities,
      goLiveId: event.goLiveId,
      calendar,
      startDay,
      basis,
      event,
    });
    const frozen = FROZEN_STATUSES.has(project.status) && project.finishDate;
    return {
      ok: true,
      event,
      derivedEvent: false,
      flexible: project.eventFlexible,
      noFixedDate: false,
      input: {
        activities: applied.activities,
        calendar,
        startDay,
        finishDay: frozen ? toDay(project.finishDate!) : applied.requestedFinish,
        bufferPct: Number(project.bufferPct),
        basis,
        earliestPossibleStart: c.today,
      },
    };
  } catch (e) {
    if (e instanceof CalendarError) return { ok: false, reason: e.message };
    throw e;
  }
}

/** Set when the earliest start has passed before the first baseline: work is counted from today (a note on Steps 5 and 6). */
function startPassedOf(c: Context): { earliestStart: Day; countedFrom: Day } | null {
  const start = c.project.startDate ? toDay(c.project.startDate) : null;
  if (!start || FROZEN_STATUSES.has(c.project.status) || c.today <= start) return null;
  return { earliestStart: start, countedFrom: c.today };
}

function emptyView(c: Context, reason: string): ScheduleView {
  return {
    event: null,
    eventDays: [],
    mode: c.project.noFixedDate ? "none" : c.project.eventStartDate ? "event" : "fixed",
    eventFlexible: c.project.eventFlexible,
    latestSafeStart: {
      withoutContingency: { status: "na", day: null },
      withContingency: { status: "na", day: null },
    },
    ready: false,
    notReadyReason: reason,
    basis: c.project.scheduleBasis,
    bufferPct: Number(c.project.bufferPct),
    calendarName: c.calendar?.name ?? "",
    weekendDays: c.calendar?.weekendDays ?? [],
    holidayDates: c.holidayDays,
    startPassed: null,
    rows: [],
    feasibility: null,
    options: [],
    conflicts: [],
    changes: [],
    hasSavedSchedule: [...c.stored.values()].some((s) => s.previous),
    gates: [],
    stakeholders: c.stakeholders,
    criticalCount: 0,
    activityCount: c.plan.activities.length,
    canEdit: c.canEdit,
  };
}

function buildRows(c: Context, fit: FitResult): ScheduleRow[] {
  const { plan } = c;
  const sched = fit.schedule.byId;
  const hasChildren = new Set(
    plan.activities.map((a) => a.parentId).filter((v): v is string => !!v)
  );
  const childrenOf = (id: string | null, ws: string | null) =>
    plan.activities.filter((a) => a.parentId === id && (id !== null || a.workstreamId === ws));
  const rows: ScheduleRow[] = [];
  const known = new Set(plan.workstreams.map((w) => w.id));

  const emit = (parentRowId: string | null, id: string) => {
    const a = plan.activities.find((x) => x.id === id)!;
    const s = sched[id];
    const kind: ScheduleRow["kind"] = hasChildren.has(id)
      ? "summary"
      : a.isGate
        ? "gate"
        : a.isMilestone || s.isEvent
          ? "milestone"
          : "task";
    const parts = [`Float: ${s.totalFloat} working day${s.totalFloat === 1 ? "" : "s"}`];
    if (s.bufferBefore > 0)
      parts.push(
        `Includes ${s.bufferBefore} buffer day${s.bufferBefore === 1 ? "" : "s"} before it`
      );
    rows.push({
      id,
      name: a.name,
      code: a.wbsCode,
      kind,
      start: s.start,
      end: s.finish,
      isCritical: s.isCritical,
      // Late is measured with no contingency: the plan is red only when the preparation itself cannot be ready.
      atRisk: (fit.bare.byId[id]?.totalFloat ?? 0) < 0,
      parentId: parentRowId,
      dependsOn: a.dependencies.map((d) => d.predecessorId),
      detail: parts.join(". "),
    });
    for (const child of childrenOf(id, null)) emit(id, child.id);
  };

  for (const w of plan.workstreams) {
    const tops = childrenOf(null, w.id);
    if (tops.length === 0) continue;
    const starts = tops.map((t) => sched[t.id].start).sort();
    const ends = tops.map((t) => sched[t.id].finish).sort();
    const wsId = `ws:${w.id}`;
    rows.push({
      id: wsId,
      name: w.name,
      code: "",
      kind: "workstream",
      start: starts[0],
      end: ends[ends.length - 1],
      isCritical: tops.some((t) => sched[t.id].isCritical),
      parentId: null,
      dependsOn: [],
    });
    for (const t of tops) emit(wsId, t.id);
  }
  // Activities in a workstream that no longer exists are still shown, at the top level.
  for (const a of plan.activities) if (!a.parentId && !known.has(a.workstreamId)) emit(null, a.id);
  return rows;
}

function buildGates(c: Context, fit: FitResult): GateView[] {
  const nameById = new Map(c.stakeholders.map((s) => [s.id, s.name]));
  return c.plan.activities
    .filter((a) => a.isGate)
    .map((a) => {
      const s = fit.schedule.byId[a.id];
      const saved = c.stored.get(a.id)?.approverStakeholderId ?? null;
      const suggested = saved ? null : suggestApprover(a.ownerRole, c.stakeholders);
      const id = saved ?? suggested;
      return {
        id: a.id,
        code: a.wbsCode,
        name: a.name,
        date: s.finish,
        bufferBefore: s.bufferBefore,
        approverStakeholderId: id,
        approverName: id ? (nameById.get(id) ?? null) : null,
        approverIsDefault: !saved && !!suggested,
      } satisfies GateView;
    })
    .sort(
      (x, y) =>
        x.date.localeCompare(y.date) || x.code.localeCompare(y.code, undefined, { numeric: true })
    );
}

/**
 * The last working day work can start and still be ready in time, with no contingency used and with all of it (for the
 * Timeline and Schedule steps).
 */
export function latestStartOf(
  input: FitInput,
  event: EventContext | null,
  noFixedDate: boolean
): LatestSafeStarts {
  if (noFixedDate)
    return {
      withoutContingency: { status: "na", day: null },
      withContingency: { status: "na", day: null },
    };
  return latestSafeStarts({
    activities: input.activities,
    goLiveId: event?.goLiveId ?? null,
    calendar: input.calendar,
    startDay: input.startDay,
    basis: input.basis,
    bufferPct: input.bufferPct,
    event,
    finishDay: event ? null : input.finishDay,
  });
}

/**
 * The ways out of a plan that is too late. With an event date that is FIXED (the default), moving the event is
 * never offered; the rest are: start earlier, parallelize, reduce scope, add resources, remove the buffer.
 */
export function optionsFor(
  input: FitInput,
  fit: FitResult,
  event: EventContext | null,
  flexible: boolean
): FeasibilityOption[] {
  return event ? eventOptions(input, fit, event, flexible) : buildOptions(input, fit);
}

function viewFrom(
  c: Context,
  input: FitInput,
  placed: EventContext | null,
  flexible = false,
  noFixedDate = false,
  derived = false
): ScheduleView {
  // An event nobody entered (worked out from the execution days) is drawn, but is not a date to be ready for.
  const event = derived ? null : placed;
  let fit: FitResult;
  try {
    fit = fitToWindow(input);
  } catch (e) {
    if (e instanceof ScheduleError || e instanceof CalendarError) return emptyView(c, e.message);
    throw e;
  }
  const previous: Record<string, PreviousDates> = {};
  for (const [id, s] of c.stored) if (s.previous) previous[id] = s.previous;
  const hasSaved = Object.keys(previous).length > 0;
  const info = { activities: input.activities, calendar: input.calendar };
  const status = event
    ? eventStatus({
        schedule: fit.schedule,
        goLiveId: event.goLiveId,
        calendar: input.calendar,
        startDay: input.startDay,
        event,
      })
    : null;
  const eventView: EventView | null =
    event && status
      ? {
          ...status,
          // Ready means the PREPARATION is in time (no contingency used): Go-Live Approval and the set-up before Event
          // Day 1. Whether the contingency also fits is a separate, lesser question (see `Feasibility`).
          ready: status.ready === null ? null : fit.feasibility.bareFits,
          requestedFinish: fit.feasibility.requestedFinish,
          preparationLateDays: fit.feasibility.preparationLateDays,
        }
      : null;
  return {
    event: eventView,
    mode: noFixedDate ? "none" : event ? "event" : "fixed",
    eventDays: placed ? eventDays(placed) : [],
    eventFlexible: flexible,
    // With an event that was worked out (not entered) there is no date to count back from.
    latestSafeStart: latestStartOf(input, event, noFixedDate || derived),
    ready: true,
    notReadyReason: null,
    basis: input.basis,
    bufferPct: input.bufferPct,
    calendarName: c.calendar?.name ?? "",
    weekendDays: c.calendar?.weekendDays ?? [],
    holidayDates: c.holidayDays,
    startPassed: startPassedOf(c),
    rows: buildRows(c, fit),
    feasibility: fit.feasibility,
    options: optionsFor(input, fit, event, flexible),
    conflicts: detectConflicts({
      next: fit.schedule,
      activities: info.activities,
      feasibility: fit.feasibility,
      calendar: info.calendar,
      previous: hasSaved ? previous : undefined,
    }),
    changes: hasSaved
      ? diffSchedules({
          previous,
          next: fit.schedule,
          activities: info.activities,
          calendar: info.calendar,
        })
      : [],
    hasSavedSchedule: hasSaved,
    gates: buildGates(c, fit),
    stakeholders: c.stakeholders,
    criticalCount: fit.schedule.criticalPath.length,
    activityCount: input.activities.length,
    canEdit: c.canEdit,
  };
}

/** Computes the schedule and the feasibility check without saving anything. Needs view access. */
export async function computeScheduleView(actor: Actor, projectId: string): Promise<ScheduleView> {
  const c = await loadContext(actor, projectId);
  const p = prepare(c);
  return p.ok
    ? viewFrom(c, p.input, p.event, p.flexible, p.noFixedDate, p.derivedEvent)
    : emptyView(c, p.reason);
}

/**
 * Computes the schedule and SAVES it on the activities (planned, early and late dates, float,
 * critical flag), plus a suggested approver on each gate that has none. The baseline is not
 * touched. The returned view still shows what changed compared with the previous save.
 */
export async function commitSchedule(actor: Actor, projectId: string): Promise<ScheduleView> {
  await loadEditable(actor, projectId);
  const c = await loadContext(actor, projectId);
  const p = prepare(c);
  if (!p.ok) throw new TimelineValidationError(p.reason);
  const view = viewFrom(c, p.input, p.event, p.flexible, p.noFixedDate, p.derivedEvent);
  if (!view.ready)
    throw new TimelineValidationError(view.notReadyReason ?? "The plan cannot be scheduled");
  const fit = fitToWindow(p.input);
  const gateSuggestions = new Map(
    view.gates
      .filter((g) => g.approverIsDefault && g.approverStakeholderId)
      .map((g) => [g.id, g.approverStakeholderId!])
  );
  await prisma.$transaction(async (tx) => {
    await writePlanned(
      tx,
      c.plan.activities.map((a) => a.id),
      fit.schedule
    );
    // Only the few gates with a suggested approver need a second write.
    for (const [gateId, stakeholderId] of gateSuggestions)
      await tx.activity.update({
        where: { id: gateId },
        data: { approverStakeholderId: stakeholderId },
      });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Schedule",
        entityId: projectId,
        action: "UPDATE",
        before: { hadSavedSchedule: view.hasSavedSchedule },
        after: {
          activities: c.plan.activities.length,
          start: fit.feasibility.startDay,
          projectedFinish: fit.feasibility.projectedFinish,
          requestedFinish: fit.feasibility.requestedFinish,
          fits: fit.feasibility.fits,
          requiredDays: fit.feasibility.requiredDays,
          windowDays: fit.feasibility.windowDays,
          criticalActivities: fit.schedule.criticalPath.length,
        },
      },
      tx
    );
  });
  // A gate's approver is its Accountable person: a matrix made before the approvers were chosen is brought in line.
  if (gateSuggestions.size > 0) await alignGateRaci(actor, projectId, "gate-approver");
  return { ...view, hasSavedSchedule: true };
}

/**
 * The smallest move of the event, in calendar days, after which the preparation fits before it. The fit only
 * ever improves as the event moves later, so a binary search finds it. Null if no move up to two years does.
 */
export function moveEventToFit(
  input: FitInput,
  event: EventContext
): { shiftDays: number; start: Day; finish: Day } | null {
  const base = input.activities.map((a) => ({ ...a, eventPin: null }));
  const fitsAt = (shift: number) => {
    const ev = {
      start: addCalendarDays(event.start, shift),
      finish: addCalendarDays(event.finish, shift),
    };
    const applied = applyEvent({
      activities: base,
      goLiveId: event.goLiveId,
      calendar: input.calendar,
      startDay: input.startDay,
      basis: input.basis,
      event: ev,
    });
    const fit = fitToWindow({
      ...input,
      activities: applied.activities,
      finishDay: applied.requestedFinish,
    });
    return fit.feasibility.fits ? ev : null;
  };
  let lo = 1;
  let hi = 730;
  if (!fitsAt(hi)) return null;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fitsAt(mid)) hi = mid;
    else lo = mid + 1;
  }
  return { shiftDays: lo, ...fitsAt(lo)! };
}

/** The options for a plan with an event: "extend the finish" becomes "move the event later". */
function eventOptions(
  input: FitInput,
  fit: FitResult,
  event: EventContext,
  flexible: boolean
): FeasibilityOption[] {
  return buildOptions(input, fit).flatMap((o) => {
    if (o.id !== "extend") return [o];
    // A fixed event date is never offered as something to move.
    if (!flexible) return [];
    const moved = moveEventToFit(input, event);
    if (!moved) return [];
    const label = `Move the event to ${moved.start} - ${moved.finish} (${moved.shiftDays} calendar days later)`;
    return [
      {
        ...o,
        title: "Move the event later",
        description: `Keep the plan as it is and move the event to the earliest date that fits: ${moved.start} - ${moved.finish}, ${moved.shiftDays} calendar days later.`,
        riskNote:
          "Everything fixed to the event date (venue, speakers, bookings, invitations) has to move with it.",
        changes: o.changes.map((c) => (c.kind === "finishDate" ? { ...c, label } : c)),
      },
    ];
  });
}

/** Maps the engine's changed activities (links, durations, removals) back onto the plan. */
function planFromApplied(plan: Plan, applied: readonly SchedActivity[]): Plan {
  const byId = new Map(applied.map((a) => [a.id, a]));
  return renumber({
    ...plan,
    activities: plan.activities
      .filter((a) => byId.has(a.id))
      .map((a) => {
        const s = byId.get(a.id)!;
        return {
          ...a,
          durationO: s.durationO,
          durationM: s.durationM,
          durationP: s.durationP,
          dependencies: s.dependencies.map((d) => ({ ...d })),
        };
      }),
  });
}

const PLAN_CHANGES = new Set(["dependency", "duration", "remove"]);

/**
 * Applies one of the feasibility options (or a subset of its changes). The options are re-computed
 * here from the stored plan; the caller only names an option and, optionally, change keys, and
 * anything the engine did not itself propose is rejected. Plan changes go through `savePlan`, so
 * all of its checks (standard items, cycles, ownership) apply. Returns the re-saved schedule.
 */
export async function applyFeasibilityOption(
  actor: Actor,
  projectId: string,
  optionId: string,
  changeKeys?: string[]
): Promise<ScheduleView> {
  const project = await loadEditable(actor, projectId);
  const c = await loadContext(actor, projectId);
  const p = prepare(c);
  if (!p.ok) throw new TimelineValidationError(p.reason);
  const fit = fitToWindow(p.input);
  const option = optionsFor(p.input, fit, p.derivedEvent ? null : p.event, p.flexible).find(
    (o) => o.id === optionId
  );
  if (!option)
    throw new TimelineValidationError("That option is no longer available. Review the plan again.");
  let chosen: OptionChange[] = option.changes;
  if (changeKeys) {
    const known = new Set(option.changes.map((x) => x.key));
    if (changeKeys.some((k) => !known.has(k)))
      throw new TimelineValidationError("One of the selected changes is no longer available.");
    chosen = option.changes.filter((x) => changeKeys.includes(x.key));
  }
  if (chosen.length === 0)
    throw new TimelineValidationError("Select at least one change to apply.");

  const planChanges = chosen.filter((x) => PLAN_CHANGES.has(x.kind));
  if (planChanges.length) {
    const applied = applyChanges(p.input, planChanges);
    await savePlan(actor, projectId, planFromApplied(c.plan, applied.activities));
  }
  for (const ch of chosen) {
    if (ch.kind === "finishDate" && p.event && !p.derivedEvent) {
      // With an event the finish is not a date anyone sets: the way to a later finish is a later event.
      const moved = moveEventToFit(p.input, p.event);
      if (!moved) throw new TimelineValidationError("The event cannot be moved far enough to fit.");
      await prisma.project.update({
        where: { id: project.id },
        data: { eventStartDate: toDate(moved.start), eventFinishDate: toDate(moved.finish) },
      });
    } else if (ch.kind === "finishDate") {
      if (!isValidDay(ch.to) || ch.to < toDay(project.startDate ?? toDate(ch.to)))
        throw new TimelineValidationError("The new finish date is not valid.");
      await prisma.project.update({
        where: { id: project.id },
        data: { finishDate: toDate(ch.to) },
      });
    } else if (ch.kind === "startDate") {
      // "Start earlier" is only ever EARLIER than the earliest start that was given.
      if (!isValidDay(ch.to) || (project.startDate && ch.to >= toDay(project.startDate)))
        throw new TimelineValidationError("The new start date is not valid.");
      await prisma.project.update({
        where: { id: project.id },
        data: { startDate: toDate(ch.to) },
      });
    } else if (ch.kind === "buffer") {
      await prisma.project.update({ where: { id: project.id }, data: { bufferPct: ch.pct } });
    }
  }
  await writeAudit({
    organizationId: actor.organizationId,
    userId: actor.userId,
    entityType: "ScheduleOption",
    entityId: projectId,
    action: "UPDATE",
    before: {
      shortfallDays: fit.feasibility.shortfallDays,
      requiredDays: fit.feasibility.requiredDays,
    },
    after: { option: option.id, changes: chosen.map((x) => x.label) },
  });
  return commitSchedule(actor, projectId);
}

/** Chooses (or clears) the approver of a gate. The gate and the stakeholder must both be in this project. */
export async function setGateApprover(
  actor: Actor,
  projectId: string,
  activityId: string,
  stakeholderId: string | null
) {
  const project = await loadEditable(actor, projectId);
  const gate = await prisma.activity.findFirst({
    where: { id: activityId, projectId: project.id, isGate: true },
    select: { id: true, name: true, approverStakeholderId: true },
  });
  if (!gate) throw new ForbiddenError("Gate not found");
  if (stakeholderId !== null) {
    const s = await prisma.stakeholder.findFirst({
      where: { id: stakeholderId, projectId: project.id },
      select: { id: true },
    });
    if (!s) throw new ForbiddenError("Stakeholder not found");
  }
  await prisma.$transaction(async (tx) => {
    await tx.activity.update({
      where: { id: gate.id },
      data: { approverStakeholderId: stakeholderId },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "GateApprover",
        entityId: gate.id,
        action: "UPDATE",
        before: { approverStakeholderId: gate.approverStakeholderId },
        after: { gate: gate.name, approverStakeholderId: stakeholderId },
      },
      tx
    );
  });
  // The approver is the gate's Accountable person in the RACI too (when the matrix already covers the gate).
  if (stakeholderId !== null) await alignGateRaci(actor, project.id, "gate-approver");
}

/**
 * The project's working calendar and date window, for features that need real dates from it
 * (recurring meetings). Needs view access; null until the timeline is complete.
 */
export async function loadSchedulingWindow(actor: Actor, projectId: string) {
  const c = await loadContext(actor, projectId);
  const p = prepare(c);
  return p.ok
    ? { calendar: p.input.calendar, startDay: p.input.startDay, finishDay: p.input.finishDay }
    : null;
}

/** The latest safe start for the Timeline step (with the preparation count): not ok while the timeline or plan is incomplete. */
export async function loadLatestSafeStart(
  actor: Actor,
  projectId: string
): Promise<{ ok: true; value: SafeStartInfo } | { ok: false; reason: string }> {
  const c = await loadContext(actor, projectId);
  const p = prepare(c);
  if (!p.ok) return { ok: false, reason: p.reason };
  const fixedEvent = !!p.event && !p.derivedEvent && !p.noFixedDate;
  return {
    ok: true,
    value: {
      ...latestStartOf(p.input, p.derivedEvent ? null : p.event, p.noFixedDate || p.derivedEvent),
      // The same preparation count Step 6, the dashboard and the exports show.
      preparation: fixedEvent ? fitToWindow(p.input).feasibility.preparation : null,
    },
  };
}
