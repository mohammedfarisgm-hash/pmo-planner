import { describe, expect, it } from "vitest";
import { preparationCountedFrom } from "@/lib/progress/feasibility-text";
import { PreparationCountLine } from "@/components/tracking/preparation-count";
import { renderIn, textOf } from "../../helpers/intl";

/**
 * Where the preparation count starts. Found in the running application (slice B): a project whose earliest start was
 * three days away said "Counted from today, Thu, 19 Nov 2026", while its figures (104 working days available) were counted
 * from the earliest start, Sun 22 Nov. The count starts today only once the start has passed (`preparationDays`: the
 * working days between the start and today are taken off; before the start there are none).
 */
describe("the day the preparation count starts", () => {
  it("is the earliest start until that day has passed, then today", () => {
    expect(preparationCountedFrom("2026-11-22", "2026-11-19")).toEqual({
      day: "2026-11-22",
      fromToday: false,
    });
    expect(preparationCountedFrom("2026-11-22", "2026-11-22")).toEqual({
      day: "2026-11-22",
      fromToday: false,
    });
    expect(preparationCountedFrom("2026-11-22", "2026-11-23")).toEqual({
      day: "2026-11-23",
      fromToday: true,
    });
    expect(preparationCountedFrom("2026-11-22", "2027-02-01")).toEqual({
      day: "2027-02-01",
      fromToday: true,
    });
  });

  it("with no start to compare with, it is today", () => {
    expect(preparationCountedFrom(null, "2026-11-19")).toEqual({
      day: "2026-11-19",
      fromToday: true,
    });
  });
});

describe("the preparation line of the dashboard", () => {
  const preparation = { neededDays: 56, neededWithContingencyDays: 62, availableDays: 104 };
  const line = (locale: "en" | "ar", startDay: string | null, today: string) =>
    textOf(
      renderIn(
        locale,
        <PreparationCountLine preparation={preparation} startDay={startDay} today={today} />
      )
    );

  it("before the earliest start it names that day, not today", () => {
    const text = line("en", "2026-11-22", "2026-11-19");
    expect(text).toContain("104 are available before Event Day 1");
    expect(text).toContain("Counted from the earliest start, Sun, 22 Nov 2026.");
    expect(text).not.toContain("Counted from today");
    expect(text).not.toContain("19 Nov 2026");
  });

  it("once the earliest start has passed it says today, as it always did", () => {
    const text = line("en", "2026-11-22", "2026-12-01");
    expect(text).toContain("Counted from today, Tue, 1 Dec 2026.");
    expect(text).not.toContain("Counted from the earliest start,");
  });

  it("says the same in Arabic, with the same day", () => {
    const before = line("ar", "2026-11-22", "2026-11-19");
    expect(before).toContain("تُحسب من أبكر بداية، الأحد، 22 نوفمبر 2026.");
    expect(before).not.toContain("19 نوفمبر");
    const after = line("ar", "2026-11-22", "2026-12-01");
    expect(after).toContain("تُحسب من اليوم، الثلاثاء، 1 ديسمبر 2026.");
    expect(after).not.toMatch(/Counted|earliest/);
  });
});
