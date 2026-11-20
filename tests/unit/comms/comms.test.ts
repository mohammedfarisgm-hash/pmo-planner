import { describe, expect, it } from "vitest";
import {
  MEETING_FREQUENCIES,
  addMonths,
  commListSchema,
  commRowSchema,
  meetingDates,
  templateCommFor,
  templateComms,
  type CommStakeholder,
} from "@/lib/comms/model";
import { commsFromAI } from "@/lib/comms/from-ai";
import { generateCommPlanSchema } from "@/lib/ai/schema/comms";
import { addCalendarDays, createCalendar, dayOfWeek, isWorkingDay } from "@/lib/scheduler";
import { rng } from "../../helpers/sched";

const cal = createCalendar(); // Sunday to Thursday
const START = "2027-03-07"; // a Sunday

describe("addMonths", () => {
  it("keeps the day of the month, clamped to the month's length", () => {
    expect(addMonths("2027-01-15", 1)).toBe("2027-02-15");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2027-12-10", 2)).toBe("2028-02-10");
    expect(addMonths("2027-03-07", 0)).toBe("2027-03-07");
    expect(addMonths("2027-03-31", 12)).toBe("2028-03-31");
  });
});

describe("meetingDates", () => {
  it("weekly: the same weekday every week, from the first working day", () => {
    const d = meetingDates("Weekly", START, "2027-04-01", cal);
    expect(d).toEqual(["2027-03-07", "2027-03-14", "2027-03-21", "2027-03-28"]);
    expect(d.every((x) => dayOfWeek(x) === 0)).toBe(true);
  });
  it("bi-weekly every 14 days and monthly on the same day of the month", () => {
    expect(meetingDates("Bi-weekly", START, "2027-04-15", cal)).toEqual([
      "2027-03-07",
      "2027-03-21",
      "2027-04-04",
    ]);
    expect(meetingDates("Monthly", "2027-03-07", "2027-06-30", cal)).toEqual([
      "2027-03-07",
      "2027-04-07",
      "2027-05-09", // 7 May 2027 is a Friday, so that month's meeting moves to Sunday
      "2027-06-07",
    ]);
  });
  it("a start on a weekend begins on the next working day", () => {
    expect(meetingDates("Weekly", "2027-03-12", "2027-03-31", cal)[0]).toBe("2027-03-14"); // Friday -> Sunday
  });
  it("a meeting that falls on a holiday moves to the next working day, and the rhythm does not drift", () => {
    const withHoliday = createCalendar({ holidays: ["2027-03-14"] });
    const d = meetingDates("Weekly", START, "2027-04-05", withHoliday);
    expect(d).toEqual(["2027-03-07", "2027-03-15", "2027-03-21", "2027-03-28", "2027-04-04"]);
  });
  it("a monthly meeting that lands on a Friday moves to Sunday", () => {
    const d = meetingDates("Monthly", "2027-03-07", "2027-05-30", cal);
    expect(d).toContain("2027-04-07");
    for (const x of d) expect(isWorkingDay(cal, x)).toBe(true);
  });
  it("daily meetings and unknown frequencies give no dates (too dense to draw)", () => {
    expect(meetingDates("Daily", START, "2027-04-01", cal)).toEqual([]);
    expect(meetingDates("As needed", START, "2027-04-01", cal)).toEqual([]);
    expect(meetingDates("At each gate", START, "2027-04-01", cal)).toEqual([]);
  });
  it("nothing outside the window, and a finish before the start gives nothing", () => {
    expect(meetingDates("Weekly", START, START, cal)).toEqual([START]);
    expect(meetingDates("Weekly", START, "2027-03-01", cal)).toEqual([]);
    for (const x of meetingDates("Weekly", START, "2027-05-01", cal))
      expect(x >= START && x <= "2027-05-01").toBe(true);
  });
  it("EVERY meeting date is a working day, for random calendars, holidays and start dates", () => {
    const r = rng(99);
    for (let t = 0; t < 300; t++) {
      const weekend = [0, 1, 2, 3, 4, 5, 6].filter(() => r.chance(0.25)).slice(0, 5);
      const start = addCalendarDays("2027-01-01", r.int(0, 300));
      const holidays = Array.from({ length: r.int(0, 30) }, () =>
        addCalendarDays(start, r.int(0, 250))
      );
      const c = createCalendar({ weekendDays: weekend, holidays });
      const finish = addCalendarDays(start, r.int(0, 400));
      for (const f of ["Weekly", "Bi-weekly", "Monthly"]) {
        const dates = meetingDates(f, start, finish, c);
        for (const d of dates) {
          expect(isWorkingDay(c, d), `${f} ${d}`).toBe(true);
          expect(d >= start && d <= finish).toBe(true);
        }
        expect(new Set(dates).size).toBe(dates.length);
        expect([...dates].sort()).toEqual(dates);
      }
    }
  });
});

describe("validation", () => {
  const ok = {
    id: "c1",
    stakeholderId: null,
    audienceLabel: "Project team",
    informationNeeded: "Priorities.",
    format: "Meeting",
    frequency: "Weekly" as const,
    channel: "Video call",
    ownerRole: "Project Manager",
    isRecurringMeeting: true,
  };
  it("accepts a valid row and rejects empty fields and unknown frequencies", () => {
    expect(commRowSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { audienceLabel: "" },
      { informationNeeded: " " },
      { format: "" },
      { channel: "" },
      { ownerRole: "" },
      { frequency: "Hourly" },
    ])
      expect(commRowSchema.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
  it("a recurring meeting must have a frequency that can repeat", () => {
    for (const f of MEETING_FREQUENCIES)
      expect(commRowSchema.safeParse({ ...ok, frequency: f }).success).toBe(true);
    expect(commRowSchema.safeParse({ ...ok, frequency: "Once" }).success).toBe(false);
    expect(
      commRowSchema.safeParse({ ...ok, frequency: "Once", isRecurringMeeting: false }).success
    ).toBe(true);
  });
});

describe("templateComms (generated from the stakeholder quadrants)", () => {
  const sts: CommStakeholder[] = [
    {
      id: "s1",
      name: "Project Sponsor",
      isExternal: false,
      quadrant: "MANAGE_CLOSELY",
      concerns: "Budget.",
    },
    {
      id: "s2",
      name: "Steering Committee",
      isExternal: false,
      quadrant: "MANAGE_CLOSELY",
      concerns: "",
    },
    {
      id: "s3",
      name: "CFO / Finance",
      isExternal: false,
      quadrant: "KEEP_SATISFIED",
      concerns: "Cost control",
    },
    {
      id: "s4",
      name: "Marketing & Communications",
      isExternal: false,
      quadrant: "KEEP_INFORMED",
      concerns: "",
    },
    { id: "s5", name: "Venue operator", isExternal: true, quadrant: "KEEP_INFORMED", concerns: "" },
    { id: "s6", name: "Regulators", isExternal: true, quadrant: "MONITOR", concerns: "" },
    { id: "s7", name: "Head of Ops", isExternal: false, quadrant: "MANAGE_CLOSELY", concerns: "" },
  ];
  const out = templateComms(sts);
  const of = (id: string) => out.filter((r) => r.stakeholderId === id);
  it("every stakeholder gets an item, and the project team gets a weekly meeting", () => {
    for (const s of sts) expect(of(s.id).length, s.name).toBeGreaterThan(0);
    expect(out.find((r) => r.stakeholderId === null)).toMatchObject({
      audienceLabel: "Project team",
      frequency: "Weekly",
      isRecurringMeeting: true,
    });
  });
  it("the cadence follows the quadrant", () => {
    expect(of("s7")[0]).toMatchObject({ frequency: "Weekly", isRecurringMeeting: true });
    expect(of("s3")[0]).toMatchObject({ frequency: "Monthly", isRecurringMeeting: false });
    expect(of("s4")[0]).toMatchObject({ frequency: "Bi-weekly" });
    expect(of("s6")[0]).toMatchObject({
      frequency: "At each milestone",
      isRecurringMeeting: false,
    });
  });
  it("the Sponsor and the Steering Committee have their own meetings", () => {
    expect(of("s1")[0]).toMatchObject({
      format: "One-to-one check-in",
      frequency: "Weekly",
      isRecurringMeeting: true,
    });
    expect(of("s2")[0]).toMatchObject({
      format: "Steering committee meeting",
      frequency: "Monthly",
      isRecurringMeeting: true,
    });
  });
  it("uses the stakeholder's concerns, and an external party gets an external-friendly channel", () => {
    expect(of("s3")[0].informationNeeded).toContain("Cost control");
    expect(of("s5")[0].channel).toBe("Email");
  });
  it("is a valid plan with unique ids, and only recurring items have a repeating frequency", () => {
    expect(commListSchema.safeParse(out).success).toBe(true);
    expect(new Set(out.map((r) => r.id)).size).toBe(out.length);
  });
  it("templateCommFor builds one item for one stakeholder", () => {
    expect(templateCommFor(sts[2])).toMatchObject({ stakeholderId: "s3", frequency: "Monthly" });
  });
});

describe("commsFromAI (untrusted model output)", () => {
  const sts: CommStakeholder[] = [
    {
      id: "S1",
      name: "Project Sponsor",
      isExternal: false,
      quadrant: "MANAGE_CLOSELY",
      concerns: "",
    },
    { id: "S2", name: "Procurement", isExternal: false, quadrant: "KEEP_INFORMED", concerns: "" },
  ];
  const keys = new Map([
    ["s1", "S1"],
    ["s2", "S2"],
  ]);
  const item = (over = {}) => ({
    stakeholder: "s1" as string | null,
    audience: "Project Sponsor",
    information: "Progress and decisions.",
    format: "Status report",
    frequency: "Weekly" as const,
    channel: "Email",
    ownerRole: "Project Manager",
    recurringMeeting: false,
    ...over,
  });
  const map = (items: ReturnType<typeof item>[]) => commsFromAI({ items }, keys, sts);

  it("links items to stakeholders by key", () => {
    expect(map([item()]).rows.find((r) => r.format === "Status report")!.stakeholderId).toBe("S1");
  });
  it("an item linked to a stakeholder is named as the register names them, not as the model worded it", () => {
    // Found in the running application: the meeting strip and the exports said "Stakeholder 1" for the Project Sponsor.
    const { rows } = map([
      item({ audience: "Stakeholder 1" }),
      item({ stakeholder: "s2", audience: "The buying team", format: "Briefing" }),
    ]);
    expect(rows.find((r) => r.stakeholderId === "S1")!.audienceLabel).toBe("Project Sponsor");
    expect(rows.find((r) => r.stakeholderId === "S2")!.audienceLabel).toBe("Procurement");
    expect(rows.some((r) => /Stakeholder 1|buying team/.test(r.audienceLabel))).toBe(false);
  });
  it("an unknown stakeholder key becomes a plain group item, with a note", () => {
    const { rows, notes } = map([item({ stakeholder: "zzz", audience: "The board" })]);
    expect(rows.find((r) => r.audienceLabel === "The board")!.stakeholderId).toBeNull();
    expect(notes.join(" ")).toMatch(/does not exist/);
  });
  it("tops up anyone the answer left out, and adds the project team meeting", () => {
    const { rows, notes } = map([item()]);
    expect(rows.some((r) => r.stakeholderId === "S2")).toBe(true);
    expect(rows.some((r) => r.audienceLabel === "Project team")).toBe(true);
    expect(notes.join(" ")).toMatch(/left out/);
  });
  it("a 'recurring meeting' that cannot repeat is not a meeting; a real one is kept", () => {
    const rows = map([
      item({ frequency: "Once", recurringMeeting: true }),
      item({ format: "Sync", recurringMeeting: true }),
    ]).rows;
    expect(rows.find((r) => r.frequency === "Once")!.isRecurringMeeting).toBe(false);
    expect(rows.find((r) => r.format === "Sync")!.isRecurringMeeting).toBe(true);
  });
  it("drops exact repeats, and the result is a valid plan", () => {
    const { rows } = map([item(), item()]);
    expect(
      rows.filter((r) => r.stakeholderId === "S1" && r.format === "Status report")
    ).toHaveLength(1);
    expect(commListSchema.safeParse(rows).success).toBe(true);
  });
});

describe("the AI output schema", () => {
  it("takes a frequency from the fixed list and a nullable stakeholder", () => {
    const i = {
      stakeholder: null,
      audience: "Team",
      information: "Updates.",
      format: "Meeting",
      frequency: "Weekly",
      channel: "Call",
      ownerRole: "PM",
      recurringMeeting: true,
    };
    expect(generateCommPlanSchema.safeParse({ items: [i, i] }).success).toBe(true);
    expect(
      generateCommPlanSchema.safeParse({ items: [{ ...i, frequency: "Hourly" }, i] }).success
    ).toBe(false);
  });
});
