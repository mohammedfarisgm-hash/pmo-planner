"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import {
  addHoliday,
  CalendarValidationError,
  createCalendar,
  deleteCalendar,
  removeHoliday,
  updateCalendar,
} from "@/server/calendars";

function back(kind: "saved" | "error", msg = "1"): never {
  redirect(`/admin/calendars?${kind}=${encodeURIComponent(msg)}`);
}

/** Runs a calendar change; validation and permission problems become a message on the page. */
async function run(fn: () => Promise<unknown>): Promise<never> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof CalendarValidationError) back("error", e.message);
    if (e instanceof ForbiddenError) back("error", "Not allowed");
    throw e;
  }
  revalidatePath("/admin/calendars");
  return back("saved");
}

const weekend = (fd: FormData) => fd.getAll("weekendDays").map((v) => Number(v));

export async function createCalendarAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(() =>
    createCalendar(actor, { name: String(fd.get("name") ?? ""), weekendDays: weekend(fd) })
  );
}

export async function updateCalendarAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(() =>
    updateCalendar(actor, String(fd.get("calendarId")), {
      name: String(fd.get("name") ?? ""),
      weekendDays: weekend(fd),
    })
  );
}

export async function deleteCalendarAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(() => deleteCalendar(actor, String(fd.get("calendarId"))));
}

export async function addHolidayAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(() =>
    addHoliday(actor, String(fd.get("calendarId")), {
      name: String(fd.get("name") ?? ""),
      date: String(fd.get("date") ?? ""),
      isBlackout: fd.get("isBlackout") === "on",
    })
  );
}

export async function removeHolidayAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(() => removeHoliday(actor, String(fd.get("holidayId"))));
}
