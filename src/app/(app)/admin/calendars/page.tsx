import { notFound } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { requireActor } from "@/lib/auth/session";
import { forReader } from "@/server/reader-language";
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

/** "Sun" ... "Sat" in the language of the formatter tag (1 January 2023 was a Sunday). */
const weekdays = (tag: string) =>
  [0, 1, 2, 3, 4, 5, 6].map((d) =>
    new Date(Date.UTC(2023, 0, 1 + d)).toLocaleDateString(tag, {
      weekday: "short",
      timeZone: "UTC",
    })
  );

function WeekendPicker({ selected }: { selected: number[] }) {
  const t = useTranslations("admin.calendars");
  const days = weekdays(useLocale());
  return (
    <fieldset className="flex flex-wrap items-center gap-3 text-sm">
      <legend className="sr-only">{t("weekendDays")}</legend>
      <span className="text-muted-foreground">{t("weekend")}</span>
      {days.map((d, i) => (
        <label key={i} className="flex items-center gap-1">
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
  const t = await getTranslations("admin.calendars");
  const ta = await getTranslations("admin");
  return (
    <section className="space-y-8">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground max-w-prose text-sm">{t("intro")}</p>
      {sp.saved && (
        <p role="status" className="rounded border border-green-600 p-2 text-sm">
          {ta("saved")}
        </p>
      )}
      {sp.error && (
        <p role="alert" className="border-destructive text-destructive rounded border p-2 text-sm">
          {await forReader(sp.error)}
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
                aria-label={t("calendarName")}
              />
              <Button type="submit" size="sm" variant="outline">
                {ta("save")}
              </Button>
            </div>
            <WeekendPicker selected={c.weekendDays} />
          </form>

          <table className="w-full text-sm">
            <caption className="sr-only">{t("holidaysFor", { name: c.name })}</caption>
            <tbody>
              {c.holidays.map((h) => (
                <tr key={h.id} className="border-t">
                  <td className="py-1.5">{h.date.toISOString().slice(0, 10)}</td>
                  <td>{h.name}</td>
                  <td className="text-muted-foreground">
                    {h.isBlackout ? t("blackout") : t("publicHoliday")}
                  </td>
                  <td className="text-end">
                    <form action={removeHolidayAction}>
                      <input type="hidden" name="holidayId" value={h.id} />
                      <Button
                        type="submit"
                        size="sm"
                        variant="ghost"
                        aria-label={t("removeLabel", { name: h.name })}
                      >
                        {t("remove")}
                      </Button>
                    </form>
                  </td>
                </tr>
              ))}
              {c.holidays.length === 0 && (
                <tr>
                  <td className="text-muted-foreground py-2">{t("noHolidays")}</td>
                </tr>
              )}
            </tbody>
          </table>

          <form action={addHolidayAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="calendarId" value={c.id} />
            <Input type="date" name="date" required className="w-40" aria-label={t("date")} />
            <Input
              name="name"
              placeholder={t("holidayName")}
              required
              className="max-w-56"
              aria-label={t("holidayName")}
            />
            <label className="flex items-center gap-1 text-sm">
              <input type="checkbox" name="isBlackout" /> {t("blackout")}
            </label>
            <Button type="submit" size="sm">
              {t("add")}
            </Button>
          </form>

          <form action={deleteCalendarAction}>
            <input type="hidden" name="calendarId" value={c.id} />
            <Button type="submit" size="sm" variant="outline">
              {c._count.projects
                ? t("deleteCalendarUsed", { n: c._count.projects })
                : t("deleteCalendar")}
            </Button>
          </form>
        </article>
      ))}

      <form action={createCalendarAction} className="space-y-3 rounded-md border p-4">
        <h2 className="font-medium">{t("newCalendar")}</h2>
        <Input
          name="name"
          placeholder={t("name")}
          required
          className="max-w-xs"
          aria-label={t("newCalendarName")}
        />
        <WeekendPicker selected={[5, 6]} />
        <Button type="submit">{t("create")}</Button>
      </form>
    </section>
  );
}
