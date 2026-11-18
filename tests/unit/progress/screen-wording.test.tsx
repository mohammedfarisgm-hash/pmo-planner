import { describe, expect, it } from "vitest";
import { renderIn, textOf } from "../../helpers/intl";
import { ImpactView } from "@/components/change/impact-view";
import { changeImpactSchema, type ChangeImpact } from "@/lib/change/impact";
import { syncExecutionActivities } from "@/lib/plan/execution";
import { GATE_KEYS, ensureStandardItems } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";
import {
  fixedDateProblemText,
  targetText,
  eventAtRiskText,
  contingencyShortText,
} from "@/lib/progress/feasibility-text";
import {
  DUE_WINDOW_DAYS,
  DUE_WINDOW_EMPTY,
  DUE_WINDOW_LABEL,
  dueThisWeek,
  noRisksText,
  type TrackedActivity,
} from "@/lib/progress/metrics";
import { applyEvent, createCalendar, detectConflicts, fitToWindow } from "@/lib/scheduler";
import { schedFromPlan } from "../../helpers/sched-from-plan";

// Screen wording: a fixed-date event never shows a "requested finish", an empty risk register does not read as good
// news, and the "due soon" list says what window it covers.
const fmt = (d: string) => `<${d}>`;

describe("what a plan is measured against", () => {
  it("a fixed-date event shows its dates, never a requested finish", () => {
    const text = targetText(
      { event: { start: "2027-02-04", finish: "2027-02-05" }, requestedFinish: "2027-02-18" },
      fmt
    );
    expect(text).toBe("event <2027-02-04> to <2027-02-05>");
    expect(text).not.toMatch(/requested/);
  });
  it("a one-day event shows the one date", () => {
    expect(
      targetText(
        { event: { start: "2027-02-04", finish: "2027-02-04" }, requestedFinish: null },
        fmt
      )
    ).toBe("event <2027-02-04>");
  });
  it("a project without an event keeps the requested finish", () => {
    expect(targetText({ event: null, requestedFinish: "2027-02-18" }, fmt)).toBe(
      "requested <2027-02-18>"
    );
  });
});

describe("conflict wording for a fixed event", () => {
  const cal = createCalendar({ weekendDays: [5, 6], holidays: [] });
  const plan = syncExecutionActivities(ensureStandardItems(templatePlan("CUSTOM")), 2).plan;
  const goLiveId = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!.id;
  const START = "2027-03-07";
  const fit = (event: { start: string; finish: string }, bufferPct = 10) => {
    const applied = applyEvent({
      activities: schedFromPlan(plan),
      goLiveId,
      calendar: cal,
      startDay: START,
      basis: "MOST_LIKELY",
      event,
    });
    const r = fitToWindow({
      activities: applied.activities,
      calendar: cal,
      startDay: START,
      finishDay: applied.requestedFinish,
      bufferPct,
      basis: "MOST_LIKELY",
    });
    return { r, applied };
  };
  const messages = (event: { start: string; finish: string }) => {
    const { r, applied } = fit(event);
    return detectConflicts({
      next: r.schedule,
      activities: applied.activities,
      feasibility: r.feasibility,
      calendar: cal,
    }).map((c) => c.message);
  };

  it("a late preparation says the event is at risk, with no requested finish or window", () => {
    const soon = { start: "2027-03-21", finish: "2027-03-22" };
    const { r } = fit(soon);
    expect(r.feasibility.bareFits).toBe(false);
    const all = messages(soon);
    expect(all).toContain(eventAtRiskText(r.feasibility.preparationLateDays));
    for (const m of all) expect(m).not.toMatch(/requested finish|the window has/);
  });

  it("an event with the preparation in time but too little room says the contingency is short", () => {
    // Find an event date where the preparation fits bare but the contingency does not: scan later dates.
    let found: { start: string; finish: string } | null = null;
    for (let d = 21; d < 300 && !found; d++) {
      const day = new Date(Date.UTC(2027, 2, d)).toISOString().slice(0, 10);
      const ev = { start: day, finish: day };
      const f = fit(ev).r.feasibility;
      if (f.bareFits && !f.fits) found = ev;
    }
    expect(found).not.toBeNull();
    const { r } = fit(found!);
    const all = messages(found!);
    expect(all).toContain(
      contingencyShortText({
        spareDays: r.feasibility.spareDays,
        neededDays: r.feasibility.contingencyDays,
        shortDays: r.feasibility.contingencyShortDays,
      })
    );
    for (const m of all) expect(m).not.toMatch(/requested finish|the window has/);
  });

  it("fixedDateProblemText picks the sentence by case", () => {
    const base = { spareDays: 2, contingencyDays: 5, contingencyShortDays: 3 };
    expect(fixedDateProblemText({ ...base, bareFits: false, preparationLateDays: 4 })).toBe(
      eventAtRiskText(4)
    );
    expect(fixedDateProblemText({ ...base, bareFits: true, preparationLateDays: 0 })).toBe(
      contingencyShortText({ spareDays: 2, neededDays: 5, shortDays: 3 })
    );
  });

  it("a plan with no fixed event keeps the requested-finish wording", () => {
    const applied = schedFromPlan(plan);
    const r = fitToWindow({
      activities: applied,
      calendar: cal,
      startDay: START,
      finishDay: "2027-03-14", // far too short a window
      bufferPct: 10,
      basis: "MOST_LIKELY",
    });
    expect(r.feasibility.preparation).toBeNull();
    const all = detectConflicts({
      next: r.schedule,
      activities: applied,
      feasibility: r.feasibility,
      calendar: cal,
    }).map((c) => c.message);
    expect(all.some((m) => /the window has/.test(m))).toBe(true);
    expect(all.some((m) => /requested finish date/.test(m))).toBe(true);
  });
});

describe("the change-impact view for a fixed event", () => {
  const base = changeImpactSchema.parse({
    summary: ["Add an activity"],
    droppedLinks: [],
    repairs: [],
    finish: {
      before: "2027-02-18",
      after: "2027-02-19",
      shiftWorkingDays: 1,
      baseline: "2027-02-18",
      requested: "2027-02-18",
      fitsBefore: true,
      fitsAfter: false,
      shortfallDaysAfter: 2,
    },
    criticalPath: { before: 1, after: 1, joined: [], left: [] },
    activities: { before: 1, after: 2, added: 1, removed: 0 },
    changes: [],
    conflicts: [],
    blockers: [],
    missedFinish: null,
  });
  const html = (i: ChangeImpact) => renderIn("en", <ImpactView impact={i} />);

  it("shows the event dates and an event-based shortfall, never 'requested'", () => {
    const out = html({ ...base, event: { start: "2027-02-04", finish: "2027-02-05" } });
    expect(out).toContain("event Thu, 4 Feb 2027 to Fri, 5 Feb 2027");
    expect(out).toContain(
      "Does not fit before the event with its contingency: short by 2 working days"
    );
    expect(out).not.toMatch(/requested/i);
  });

  it("an impact without an event (or stored before the field existed) keeps the requested finish", () => {
    expect(base.event).toBeNull(); // the schema default
    const out = html(base);
    expect(out).toContain("requested Thu, 18 Feb 2027");
    expect(out).toContain("Misses the requested finish by 2 working days");
  });

  it("in Arabic the same impact keeps its figures and dates, and no English sentence is left", () => {
    const event = { start: "2027-02-04", finish: "2027-02-05" };
    const out = textOf(renderIn("ar", <ImpactView impact={{ ...base, event }} />));
    expect(out).toContain("الفعالية من الخميس، 4 فبراير 2027 إلى الجمعة، 5 فبراير 2027");
    expect(out).toContain("لا يتسع قبل الفعالية مع احتياطيه: النقص يوما عمل.");
    expect(out).not.toMatch(/[٠-٩]/);
    // What is left in Latin letters is what a person wrote (the activity names of the stored change lines).
    expect(out).not.toMatch(
      /Finish date|Critical path|working day|requested|Baseline|critical activities|added|removed/
    );
  });
});

describe("the risk register on the dashboard", () => {
  it("an empty register says so, and does not say there are no open risks", () => {
    expect(noRisksText(0)).toBe("Risk register is empty.");
    expect(noRisksText(0)).not.toMatch(/no open risks/i);
  });
  it("a register whose risks are all closed says that", () => {
    expect(noRisksText(1)).toBe("No open risks: the only risk in the register is closed.");
    expect(noRisksText(4)).toBe("No open risks: all 4 risks in the register are closed.");
  });
});

describe("the due-soon window", () => {
  const act = (id: string, plannedFinish: string): TrackedActivity =>
    ({
      id,
      parentId: null,
      wbsCode: id,
      name: id,
      isMilestone: false,
      isGate: false,
      status: "NOT_STARTED",
      percentComplete: 0,
      plannedStart: plannedFinish,
      plannedFinish,
      plannedDuration: 1,
      actualStart: null,
      actualFinish: null,
      assigneeId: null,
    }) as unknown as TrackedActivity;
  const today = "2027-03-15";
  const list = [
    act("yesterday", "2027-03-14"),
    act("last", "2027-03-21"),
    act("after", "2027-03-22"),
  ];

  it("covers today and the six days after it: seven days, no more", () => {
    expect(DUE_WINDOW_DAYS).toBe(7);
    const ids = dueThisWeek(list, today).map((a) => a.id);
    expect(ids).toContain("last"); // today + 6
    expect(ids).not.toContain("after"); // today + 7
    expect(ids).not.toContain("yesterday");
  });
  it("is named for what it covers, not 'this week'", () => {
    expect(DUE_WINDOW_LABEL).toBe("Due in the next 7 days");
    expect(DUE_WINDOW_EMPTY).toBe("Nothing is due in the next 7 days.");
    expect(DUE_WINDOW_LABEL).not.toMatch(/this week/i);
  });
});
