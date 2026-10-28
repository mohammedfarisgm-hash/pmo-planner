import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { assertOrgPermission, ForbiddenError } from "@/lib/auth/permissions";
import type { Actor } from "@/server/accounts";

export class CalendarValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalendarValidationError";
  }
}

export const calendarInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  // 0 = Sunday ... 6 = Saturday. At least one working day must remain.
  weekendDays: z
    .array(z.number().int().min(0).max(6))
    .max(6)
    .transform((d) => [...new Set(d)].sort((a, b) => a - b)),
});
export type CalendarInput = z.input<typeof calendarInputSchema>;

export const holidayInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  isBlackout: z.boolean().default(false),
});
export type HolidayInput = z.input<typeof holidayInputSchema>;

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw new CalendarValidationError(r.error.issues[0]?.message ?? "Invalid input");
  return r.data;
}

/** Calendar days are stored as UTC midnight so they never shift with the server time zone. */
export function parseCalendarDate(ymd: string): Date {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== ymd)
    throw new CalendarValidationError("Not a real calendar date");
  return d;
}

async function ownCalendar(actor: Actor, calendarId: string) {
  const cal = await prisma.calendar.findFirst({
    where: { id: calendarId, organizationId: actor.organizationId },
  });
  // A foreign and a missing calendar look the same.
  if (!cal) throw new ForbiddenError("Calendar not found");
  return cal;
}

export async function listCalendars(actor: Actor) {
  assertOrgPermission(actor.role, "org:manage_calendars");
  return prisma.calendar.findMany({
    where: { organizationId: actor.organizationId },
    orderBy: { createdAt: "asc" },
    include: {
      // Org-wide entries only; project-specific blackouts belong to the project.
      holidays: { where: { projectId: null }, orderBy: { date: "asc" } },
      _count: { select: { projects: true } },
    },
  });
}

export async function createCalendar(actor: Actor, input: CalendarInput) {
  assertOrgPermission(actor.role, "org:manage_calendars");
  const data = parse(calendarInputSchema, input);
  if (data.weekendDays.length >= 7)
    throw new CalendarValidationError("Keep at least one working day");
  return prisma.$transaction(async (tx) => {
    const cal = await tx.calendar.create({
      data: { ...data, organizationId: actor.organizationId },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Calendar",
        entityId: cal.id,
        action: "CREATE",
        after: cal,
      },
      tx
    );
    return cal;
  });
}

export async function updateCalendar(actor: Actor, calendarId: string, input: CalendarInput) {
  assertOrgPermission(actor.role, "org:manage_calendars");
  const data = parse(calendarInputSchema, input);
  if (data.weekendDays.length >= 7)
    throw new CalendarValidationError("Keep at least one working day");
  const before = await ownCalendar(actor, calendarId);
  return prisma.$transaction(async (tx) => {
    const after = await tx.calendar.update({ where: { id: before.id }, data });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Calendar",
        entityId: before.id,
        action: "UPDATE",
        before,
        after,
      },
      tx
    );
    return after;
  });
}

export async function deleteCalendar(actor: Actor, calendarId: string) {
  assertOrgPermission(actor.role, "org:manage_calendars");
  const before = await ownCalendar(actor, calendarId);
  const [others, inUse] = await Promise.all([
    prisma.calendar.count({
      where: { organizationId: actor.organizationId, id: { not: before.id } },
    }),
    prisma.project.count({
      where: { organizationId: actor.organizationId, calendarId: before.id },
    }),
  ]);
  if (others === 0)
    throw new CalendarValidationError("An organization needs at least one calendar");
  if (inUse > 0)
    throw new CalendarValidationError(
      `Used by ${inUse} project(s); move them to another calendar first`
    );
  await prisma.$transaction(async (tx) => {
    await tx.calendar.delete({ where: { id: before.id } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Calendar",
        entityId: before.id,
        action: "DELETE",
        before,
      },
      tx
    );
  });
}

export async function addHoliday(actor: Actor, calendarId: string, input: HolidayInput) {
  assertOrgPermission(actor.role, "org:manage_calendars");
  const data = parse(holidayInputSchema, input);
  const date = parseCalendarDate(data.date);
  const cal = await ownCalendar(actor, calendarId);
  const dup = await prisma.holiday.findFirst({
    where: { calendarId: cal.id, projectId: null, date },
  });
  if (dup) throw new CalendarValidationError("That date is already marked on this calendar");
  return prisma.$transaction(async (tx) => {
    const h = await tx.holiday.create({
      data: { calendarId: cal.id, name: data.name, date, isBlackout: data.isBlackout },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Holiday",
        entityId: h.id,
        action: "CREATE",
        after: h,
      },
      tx
    );
    return h;
  });
}

export async function removeHoliday(actor: Actor, holidayId: string) {
  assertOrgPermission(actor.role, "org:manage_calendars");
  const before = await prisma.holiday.findFirst({
    where: { id: holidayId, calendar: { organizationId: actor.organizationId } },
  });
  if (!before) throw new ForbiddenError("Holiday not found");
  await prisma.$transaction(async (tx) => {
    await tx.holiday.delete({ where: { id: before.id } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Holiday",
        entityId: before.id,
        action: "DELETE",
        before,
      },
      tx
    );
  });
}
