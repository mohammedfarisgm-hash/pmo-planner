import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { listCalendars } from "@/server/calendars";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addHolidayAction,
  createCalendarAction,
  deleteCalendarAction,
  removeHolidayAction,
  updateCalendarAction,
} from "./actions";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function WeekendPicker({ selected }: { selected: number[] }) {
  return (
    <fieldset className="flex flex-wrap items-center gap-3 text-sm">
      <legend className="sr-only">Weekend days</legend>
      <span className="text-muted-foreground">Weekend:</span>
      {DAYS.map((d, i) => (
        <label key={d} className="flex items-center gap-1">
          <input
            type="checkbox"
            name="weekendDays"
            value={i}
            defaultChecked={selected.includes(i)}
          />
          {d}
        </label>
      ))}
    </fieldset>
  );
}

export default async function CalendarsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "org:manage_calendars")) notFound();
  const [calendars, sp] = await Promise.all([listCalendars(actor), searchParams]);
  return (
    <section className="space-y-8">
      <h1 className="text-2xl font-semibold">Calendars and holidays</h1>
      <p className="text-muted-foreground max-w-prose text-sm">
        The working week and the holidays the scheduler will skip. The default is Sunday to Thursday
        with Friday and Saturday off. Projects pick one of these calendars and can add their own
        blackout dates.
      </p>
      {sp.saved && (
        <p role="status" className="rounded border border-green-600 p-2 text-sm">
          Saved.
        </p>
      )}
      {sp.error && (
        <p role="alert" className="border-destructive text-destructive rounded border p-2 text-sm">
          {sp.error}
        </p>
      )}

      {calendars.map((c) => (
        <article key={c.id} className="space-y-4 rounded-md border p-4" data-testid="calendar">
          <form action={updateCalendarAction} className="space-y-3">
            <input type="hidden" name="calendarId" value={c.id} />
            <div className="flex items-center gap-2">
              <Input
                name="name"
                defaultValue={c.name}
                required
                className="max-w-xs"
                aria-label="Calendar name"
              />
              <Button type="submit" size="sm" variant="outline">
                Save
              </Button>
            </div>
            <WeekendPicker selected={c.weekendDays} />
          </form>

          <table className="w-full text-sm">
            <caption className="sr-only">Holidays for {c.name}</caption>
            <tbody>
              {c.holidays.map((h) => (
                <tr key={h.id} className="border-t">
                  <td className="py-1.5">{h.date.toISOString().slice(0, 10)}</td>
                  <td>{h.name}</td>
                  <td className="text-muted-foreground">
                    {h.isBlackout ? "Blackout" : "Public holiday"}
                  </td>
                  <td className="text-right">
                    <form action={removeHolidayAction}>
                      <input type="hidden" name="holidayId" value={h.id} />
                      <Button
                        type="submit"
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${h.name}`}
                      >
                        Remove
                      </Button>
                    </form>
                  </td>
                </tr>
              ))}
              {c.holidays.length === 0 && (
                <tr>
                  <td className="text-muted-foreground py-2">No holidays yet.</td>
                </tr>
              )}
            </tbody>
          </table>

          <form action={addHolidayAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="calendarId" value={c.id} />
            <Input type="date" name="date" required className="w-40" aria-label="Date" />
            <Input
              name="name"
              placeholder="Holiday name"
              required
              className="max-w-56"
              aria-label="Holiday name"
            />
            <label className="flex items-center gap-1 text-sm">
              <input type="checkbox" name="isBlackout" /> Blackout
            </label>
            <Button type="submit" size="sm">
              Add
            </Button>
          </form>

          <form action={deleteCalendarAction}>
            <input type="hidden" name="calendarId" value={c.id} />
            <Button type="submit" size="sm" variant="outline">
              Delete calendar{c._count.projects ? ` (used by ${c._count.projects})` : ""}
            </Button>
          </form>
        </article>
      ))}

      <form action={createCalendarAction} className="space-y-3 rounded-md border p-4">
        <h2 className="font-medium">New calendar</h2>
        <Input
          name="name"
          placeholder="Name"
          required
          className="max-w-xs"
          aria-label="New calendar name"
        />
        <WeekendPicker selected={[5, 6]} />
        <Button type="submit">Create calendar</Button>
      </form>
    </section>
  );
}
