import { describe, expect, it } from "vitest";
import {
  contingencyShortText,
  eventAtRiskText,
  fixedDateProblemText,
  preparationCountText,
  preparationExplained,
  readyInTimeText,
  PREPARATION_COUNT_EXPLAINED,
} from "@/lib/progress/feasibility-text";
import { bufferLeftText, bufferText, type BufferView } from "@/lib/progress/buffer";
import { ragStatus, type RagInput } from "@/lib/progress/metrics";
import {
  decisionFacts,
  type ExportActivity,
  type ExportChange,
  type ExportRisk,
} from "@/lib/exports/model";
import { statusFacts, templateStatusText, type StatusFacts } from "@/lib/exports/status-facts";
import { labeller, type L } from "@/lib/exports/lang";
import { sampleModel } from "../../helpers/export-model";
import { arabicFigures, leftoverEnglish } from "../../helpers/export-text";

/**
 * Every sentence the application builds from figures, in English (exactly what it always said) and in Arabic (the same
 * figures and dates, the application's words in Arabic, names as written).
 */
const EN = labeller("en");
const AR = labeller("ar");
const both = (f: (L: L) => string) => ({ en: f(EN), ar: f(AR) });
// Arabic writes one and two as words ("يوم عمل واحد", "يوما عمل"): they are read back as 1 and 2.
const figures = arabicFigures;
const NAMES = [
  "Annual Conference 2027",
  "Charter Sign-off",
  "Go-Live Approval",
  "Plan Approval",
  "Scope & Requirements",
  "Venue & Logistics",
  "Venue",
  "Register",
  "Quarterly review",
  "Key people leave",
];

/** The Arabic one has the same figures, is Arabic, and has no English of the application's own. */
function expectArabicOf({ en, ar }: { en: string; ar: string }) {
  expect(ar, en).not.toBe(en);
  expect(ar).toMatch(/[ء-ي]/);
  expect(figures(ar), `${en}\n${ar}`).toBe(figures(en));
  expect(leftoverEnglish(ar, NAMES), ar).toEqual([]);
}

describe("the preparation, the contingency and the event at risk", () => {
  const prep = { neededDays: 36, neededWithContingencyDays: 42, availableDays: 38 };
  const cases: [string, { en: string; ar: string }, string?][] = [
    [
      "late 1 day",
      both((L) => eventAtRiskText(1, L)),
      "Event at risk: preparation finishes 1 working day after Event Day 1.",
    ],
    [
      "late 5 days",
      both((L) => eventAtRiskText(5, L)),
      "Event at risk: preparation finishes 5 working days after Event Day 1.",
    ],
    [
      "contingency short",
      both((L) => contingencyShortText({ spareDays: 2, neededDays: 6, shortDays: 4 }, L)),
      "Ready in time with 2 working days to spare, but the contingency needs 6. Short by 4.",
    ],
    [
      "contingency short, 1 spare",
      both((L) => contingencyShortText({ spareDays: 1, neededDays: 6, shortDays: 5 }, L)),
      "Ready in time with 1 working day to spare, but the contingency needs 6. Short by 5.",
    ],
    [
      "ready in time",
      both((L) =>
        readyInTimeText({ neededDays: 30, neededWithContingencyDays: 33, availableDays: 40 }, L)!
      ),
      "Ready in time: 10 working days spare, 7 after contingency.",
    ],
    [
      "preparation count, contingency short",
      both((L) => preparationCountText(prep, L)),
      "The preparation needs 36 working days (42 with the contingency); 38 are available before Event Day 1.",
    ],
    [
      "preparation count, ready in time",
      both((L) =>
        preparationCountText(
          { neededDays: 30, neededWithContingencyDays: 33, availableDays: 40 },
          L
        )
      ),
      "The preparation needs 30 working days (33 with the contingency); 40 are available before Event Day 1. Ready in time: 10 working days spare, 7 after contingency.",
    ],
    [
      "problem: late",
      both((L) =>
        fixedDateProblemText(
          {
            bareFits: false,
            preparationLateDays: 3,
            spareDays: 0,
            contingencyDays: 6,
            contingencyShortDays: 6,
          },
          L
        )
      ),
      "Event at risk: preparation finishes 3 working days after Event Day 1.",
    ],
    [
      "problem: contingency",
      both((L) =>
        fixedDateProblemText(
          {
            bareFits: true,
            preparationLateDays: 0,
            spareDays: 2,
            contingencyDays: 6,
            contingencyShortDays: 4,
          },
          L
        )
      ),
      "Ready in time with 2 working days to spare, but the contingency needs 6. Short by 4.",
    ],
  ];
  it.each(cases)("%s", (_name, texts, english) => {
    if (english) expect(texts.en).toBe(english);
    expectArabicOf(texts);
  });

  it("no ready-in-time sentence when it does not fit; the explanation is translated whole", () => {
    expect(
      readyInTimeText({ neededDays: 40, neededWithContingencyDays: 44, availableDays: 38 })
    ).toBeNull();
    expect(preparationExplained(EN)).toBe(PREPARATION_COUNT_EXPLAINED);
    expect(preparationExplained(AR)).toMatch(/[ء-ي]/);
    expect(figures(preparationExplained(AR))).toBe(figures(PREPARATION_COUNT_EXPLAINED));
  });

  it("the sentences without a labeller are English, as before", () => {
    expect(eventAtRiskText(2)).toBe(
      "Event at risk: preparation finishes 2 working days after Event Day 1."
    );
    expect(preparationCountText(prep)).toContain("The preparation needs 36 working days");
  });
});

describe("the contingency buffer", () => {
  const view = (over: Partial<BufferView> = {}): BufferView => ({
    pct: 10,
    of: "preparation path",
    totalDays: 6,
    leftDays: null,
    beforeGates: [
      { name: "Plan Approval", days: 2 },
      { name: "Go-Live Approval", days: 4 },
    ],
    heldBefore: null,
    tailDays: 0,
    tailWithinGates: false,
    noRoomDays: 0,
    tailStart: null,
    tailFinish: null,
    lastActivityFinish: "2027-06-09",
    projectedFinish: "2027-06-09",
    ...over,
  });
  it.each([
    [
      "before the gates",
      view(),
      "6 working days of contingency (10% of the preparation path): 6 working days before approval gates (2 before Plan Approval, 4 before Go-Live Approval).",
    ],
    [
      "at the end",
      view({
        of: "critical path",
        beforeGates: [],
        totalDays: 3,
        tailDays: 3,
        tailStart: "2027-06-10",
        tailFinish: "2027-06-14",
      }),
      "3 working days of contingency (10% of the critical path): 3 working days at the end of the project, 2027-06-10 to 2027-06-14.",
    ],
    // A reserve in front of Go-Live Approval that the fixed date does not leave room for in full.
    [
      "a reserve, one day held, the rest carried at the end",
      view({
        totalDays: 3,
        beforeGates: [{ name: "Go-Live Approval", days: 1 }],
        noRoomDays: 2,
        tailDays: 2,
        tailStart: "2027-06-10",
        tailFinish: "2027-06-11",
      }),
      "3 working days of contingency (10% of the preparation path): 1 working day before approval gates (1 before Go-Live Approval); 2 working days that the fixed date leaves no room for, with 2 working days carried at the end of the project, 2027-06-10 to 2027-06-11.",
    ],
    [
      "a reserve, part held, less than the rest carried at the end",
      view({
        totalDays: 14,
        leftDays: 2,
        beforeGates: [{ name: "Go-Live Approval", days: 2 }],
        noRoomDays: 12,
        tailDays: 10,
      }),
      "14 working days of contingency set aside, 2 left. Set aside as 10% of the preparation path: 2 working days before approval gates (2 before Go-Live Approval); 12 working days that the fixed date leaves no room for, with 10 working days carried at the end of the project.",
    ],
    [
      "a reserve, none of it held and nothing at the end",
      view({ totalDays: 4, beforeGates: [], noRoomDays: 4 }),
      "4 working days of contingency (10% of the preparation path): 4 working days that the fixed date leaves no room for.",
    ],
    [
      "a tail with no dates",
      view({ beforeGates: [], totalDays: 2, tailDays: 2 }),
      "2 working days of contingency (10% of the preparation path): 2 working days at the end of the project.",
    ],
    // Shared out over the gates, the days at the end are some of the days before the gates, not more of them.
    [
      "shared out over the gates, two of them carried at the end",
      view({
        of: "critical path",
        totalDays: 5,
        beforeGates: [
          { name: "Charter Sign-off", days: 1 },
          { name: "Plan Approval", days: 4 },
        ],
        tailDays: 2,
        tailWithinGates: true,
        tailStart: "2027-06-10",
        tailFinish: "2027-06-11",
      }),
      "5 working days of contingency (10% of the critical path): 5 working days before approval gates (1 before Charter Sign-off, 4 before Plan Approval); with 2 working days carried at the end of the project as well, 2027-06-10 to 2027-06-11, where a lead-in did not lengthen the schedule.",
    ],
    [
      "the same after a baseline, with no dates for the end",
      view({
        totalDays: 6,
        leftDays: 6,
        tailDays: 1,
        tailWithinGates: true,
      }),
      "6 working days of contingency set aside, 6 left. Set aside as 10% of the preparation path: 6 working days before approval gates (2 before Plan Approval, 4 before Go-Live Approval); with 1 working day carried at the end of the project as well, where a lead-in did not lengthen the schedule.",
    ],
    // After a baseline: what was set aside and what is left of it come first.
    [
      "after a baseline, before the gates, part of it used",
      view({ leftDays: 4 }),
      "6 working days of contingency set aside, 4 left. Set aside as 10% of the preparation path: 6 working days before approval gates (2 before Plan Approval, 4 before Go-Live Approval).",
    ],
    [
      "after a baseline, all of it before Go-Live Approval, all of it left",
      view({
        leftDays: 6,
        beforeGates: [{ name: "Go-Live Approval", days: 6 }],
        heldBefore: "Go-Live Approval",
      }),
      "6 working days of contingency set aside, 6 left. Set aside as 10% of the preparation path, all of it before Go-Live Approval.",
    ],
    [
      "after a baseline, none left",
      view({
        leftDays: 0,
        beforeGates: [{ name: "Go-Live Approval", days: 6 }],
        heldBefore: "Go-Live Approval",
      }),
      "6 working days of contingency set aside, none left. Set aside as 10% of the preparation path, all of it before Go-Live Approval.",
    ],
    [
      "after a baseline, at the end, one left",
      view({
        of: "critical path",
        leftDays: 1,
        beforeGates: [],
        totalDays: 3,
        tailDays: 3,
        tailStart: "2027-06-10",
        tailFinish: "2027-06-14",
      }),
      "3 working days of contingency set aside, 1 left. Set aside as 10% of the critical path: 3 working days at the end of the project, 2027-06-10 to 2027-06-14.",
    ],
  ])("%s", (_n, b, english) => {
    const texts = both((L) => bufferText(b, L));
    expect(texts.en).toBe(english);
    expectArabicOf(texts);
  });
  it("none", () => {
    expect(bufferText(null)).toBe("No contingency buffer.");
    expectArabicOf(both((L) => bufferText(null, L)));
  });
  it("the short form, for a deck's cell: said only after a baseline", () => {
    expect(bufferLeftText(view())).toBeNull();
    expect(bufferLeftText(null)).toBeNull();
    const some = both((L) => bufferLeftText(view({ leftDays: 4 }), L) ?? "");
    expect(some.en).toBe("6 working days of contingency set aside, 4 left");
    expect(some.ar).toBe("خُصص للاحتياطي 6 أيام عمل، والمتبقي منها 4");
    expectArabicOf(some);
    const none = both((L) => bufferLeftText(view({ leftDays: 0 }), L) ?? "");
    expect(none.en).toBe("6 working days of contingency set aside, none left");
    expect(none.ar).toBe("خُصص للاحتياطي 6 أيام عمل، ولم يبقَ منها شيء");
    expectArabicOf(none);
    // the long line begins with exactly these words
    expect(bufferText(view({ leftDays: 4 })).startsWith(some.en + ". ")).toBe(true);
  });
});

describe("the RAG reasons", () => {
  const base: RagInput = {
    spi: 0.9,
    pv: 20,
    forecastFinish: "2027-06-09",
    baselineFinish: "2027-06-09",
    requestedFinish: "2027-06-30",
    amberPct: 95,
    redPct: 80,
  };
  it.each([
    ["amber SPI", { ...base }],
    ["red SPI, forecast on the baseline", { ...base, spi: 0.5 }],
    ["red SPI", { ...base, spi: 0.5, forecastFinish: "2027-06-12" }],
    ["event at risk", { ...base, spi: null, eventAtRiskDays: 3, requestedFinish: null }],
    [
      "contingency short",
      { ...base, spi: null, contingencyShort: { spareDays: 1, neededDays: 6, shortDays: 5 } },
    ],
    ["after the requested finish", { ...base, spi: null, forecastFinish: "2027-07-02" }],
    ["after the baseline finish", { ...base, spi: null, forecastFinish: "2027-06-12" }],
  ] as [string, RagInput][])("%s", (_n, input) => {
    const en = ragStatus(input).reasons;
    const ar = ragStatus(input, AR).reasons;
    expect(en.length).toBeGreaterThan(0);
    expect(ar.length).toBe(en.length);
    en.forEach((e, i) => expectArabicOf({ en: e, ar: ar[i] }));
    // the state itself never depends on the language
    expect(ragStatus(input, AR).rag).toBe(ragStatus(input).rag);
  });
});

describe("the deck's summary and next steps", () => {
  const facts = (over: Partial<StatusFacts> = {}): StatusFacts => ({
    project: "Annual Conference 2027",
    exportDate: "2027-04-12",
    baselineVersion: 2,
    status: "Executing",
    rag: "AMBER",
    ragReasons: ["A reason"],
    spi: 0.9,
    overallPercent: 27,
    requestedFinish: "2027-06-30",
    baselineFinish: "2027-06-09",
    forecastFinish: "2027-06-12",
    finishVarianceDays: 3,
    overdueCount: 3,
    workstreams: [
      { name: "Scope & Requirements", percentComplete: 100 },
      { name: "Venue & Logistics", percentComplete: 61 },
    ],
    upcomingMilestones: [
      { code: "1.3", name: "Charter Sign-off", date: "2027-04-02" },
      { code: "1.9", name: "Plan Approval", date: "2027-04-12" },
      { code: "1.12", name: "Go-Live Approval", date: "2027-06-02" },
    ],
    topRisks: [],
    riskRegister: { total: 0, open: 0 },
    changeRequests: { approved: 2, pending: 1, rejected: 0, withdrawn: 0 },
    counts: { decisions: 2, workstreamsComplete: 1, workstreams: 2 },
    decisions: [],
    ...over,
  });

  it("English is what it always said, plus 'overdue since' for a past date", () => {
    const t = templateStatusText(facts({ ragReasons: [] }));
    expect(t.headline).toBe("Annual Conference 2027 is at risk");
    expect(t.summary).toBe(
      "Annual Conference 2027 is 27% complete. The forecast finish is 2027-06-12, 3 working days later than the baseline finish. The requested finish is 2027-06-30. The Schedule Performance Index is 0.90. 3 activities are overdue."
    );
    expect(t.highlights).toEqual([
      "1 workstream complete: Scope & Requirements.",
      "2 change requests approved so far.",
      "The risk register is empty.",
    ]);
    expect(t.nextSteps).toEqual([
      "Reach 1.3 Charter Sign-off (overdue since 2027-04-02).",
      "Reach 1.9 Plan Approval by 2027-04-12.",
      "Reach 1.12 Go-Live Approval by 2027-06-02.",
      "Clear the 3 overdue activities.",
    ]);
  });

  it.each([
    ["everything", facts({ ragReasons: ["Reason one"] })],
    [
      "nothing started, no forecast",
      facts({
        rag: null,
        baselineVersion: null,
        forecastFinish: null,
        finishVarianceDays: null,
        requestedFinish: null,
        spi: null,
        overdueCount: 0,
        workstreams: [],
        upcomingMilestones: [],
        changeRequests: { approved: 0, pending: 0, rejected: 0, withdrawn: 0 },
        riskRegister: { total: 3, open: 2 },
      }),
    ],
    [
      "on the baseline, one overdue",
      facts({
        rag: "GREEN",
        ragReasons: [],
        finishVarianceDays: 0,
        overdueCount: 1,
        workstreams: [{ name: "Venue", percentComplete: 40 }],
      }),
    ],
    [
      "earlier than the baseline, a decision",
      facts({
        rag: "RED",
        ragReasons: [],
        finishVarianceDays: -2,
        overdueCount: 0,
        decisions: [
          { id: 0, kind: "CHANGE_REQUEST", ref: "#1", text: "x" },
          { id: 1, kind: "OVERDUE_GATE", ref: "1.3", text: "y" },
          { id: 2, kind: "PLAN_LATE", ref: "Finish", text: "z" },
        ],
        upcomingMilestones: [{ code: "1.3", name: "Charter Sign-off", date: null }],
      }),
    ],
  ])("%s: the Arabic deck text has the same figures and no English sentence", (_n, f) => {
    const en = templateStatusText(f);
    const ar = templateStatusText(f, AR);
    expectArabicOf({ en: en.headline, ar: ar.headline });
    expectArabicOf({ en: en.summary, ar: ar.summary });
    expect(ar.highlights.length).toBe(en.highlights.length);
    // the reasons are passed through as they were given (the model builds them in the language)
    en.highlights.forEach((h, i) => {
      if (f.ragReasons.includes(h)) expect(ar.highlights[i]).toBe(h);
      else expectArabicOf({ en: h, ar: ar.highlights[i] });
    });
    expect(ar.nextSteps.length).toBe(en.nextSteps.length);
    en.nextSteps.forEach((s, i) => expectArabicOf({ en: s, ar: ar.nextSteps[i] }));
  });

  it("the facts of the real sample model give a deck text in Arabic with no English of the application's", () => {
    const f = statusFacts(sampleModel());
    const ar = templateStatusText(f, AR);
    for (const t of [ar.headline, ar.summary, ...ar.highlights, ...ar.nextSteps])
      expect(
        leftoverEnglish(t, [
          f.project,
          ...f.workstreams.map((w) => w.name),
          ...f.upcomingMilestones.map((m) => m.name),
          ...f.ragReasons,
        ])
      ).toEqual([]);
  });
});

describe("the decisions", () => {
  const act = (over: Partial<ExportActivity>) =>
    ({
      kind: "gate",
      code: "1.3",
      name: "Charter Sign-off",
      status: "NOT_STARTED",
      forecastFinish: "2027-04-01",
      plannedFinish: "2027-04-01",
      ...over,
    }) as ExportActivity;
  const change = (over: Partial<ExportChange>) =>
    ({
      number: 4,
      title: "Quarterly review",
      status: "PENDING",
      finishShiftWorkingDays: 5,
      ...over,
    }) as ExportChange;
  const risk = {
    title: "Key people leave",
    score: 20,
    level: "CRITICAL",
    status: "OPEN",
    ownerRole: "",
  } as ExportRisk;
  const input = (over: Record<string, unknown> = {}) => ({
    late: {
      lateByDays: 3,
      eventAtRiskDays: 2,
      requestedFinish: "2027-06-30",
      forecastFinish: "2027-07-05",
    },
    today: "2027-04-12",
    changes: [
      change({}),
      change({ number: 5, finishShiftWorkingDays: 0 }),
      change({ number: 6, finishShiftWorkingDays: -1 }),
    ],
    readiness: {
      blockers: [
        {
          kind: "PENDING_REPLAN",
          message:
            "14 activities have moved since the plan was last accepted. Review and confirm the re-plan first.",
          fixIn: "replan",
          activityIds: [],
        },
        {
          kind: "RACI",
          message: "1.1 Project Charter: needs one accountable person",
          fixIn: "raci",
          activityIds: [],
        },
        {
          kind: "GATE_APPROVER",
          message: "1.3 Charter Sign-off: choose who approves this gate.",
          fixIn: "gates",
          activityIds: [],
        },
        {
          kind: "MISSED_FINISH",
          message:
            "The plan finishes on 2027-07-05, 3 working days after the requested finish of 2027-06-30.",
          fixIn: "schedule",
          activityIds: [],
        },
        {
          kind: "MISSED_FINISH",
          message: "Event at risk: preparation finishes 2 working days after Event Day 1.",
          fixIn: "schedule",
          activityIds: [],
        },
        {
          kind: "PLAN_INVALID",
          message: "The plan has 2 errors: a; b",
          fixIn: "plan",
          activityIds: [],
        },
        {
          kind: "NO_SCHEDULE",
          message: "Set the earliest start first.",
          fixIn: "schedule",
          activityIds: [],
        },
        {
          kind: "SCHEDULE_CONFLICT",
          message: "Something conflicts.",
          fixIn: "schedule",
          activityIds: [],
        },
        {
          kind: "NO_EVENT_DATES",
          message: "Give the event dates.",
          fixIn: "timeline",
          activityIds: [],
        },
      ],
    },
    risks: [risk],
    activities: [act({})],
    ...over,
  });
  it("every kind of decision, in English as before and in Arabic with the same figures", () => {
    const en = decisionFacts(input() as never);
    const ar = decisionFacts(input() as never, AR);
    expect(en.map((d) => d.kind)).toEqual(ar.map((d) => d.kind));
    expect(new Set(en.map((d) => d.kind))).toEqual(
      new Set([
        "PLAN_LATE",
        "CHANGE_REQUEST",
        "BASELINE_BLOCKER",
        "REPLAN_CONFIRM",
        "RED_RISK_NO_OWNER",
        "OVERDUE_GATE",
      ])
    );
    expect(en[0].text).toBe(
      "Event at risk: preparation finishes 2 working days after Event Day 1. The plan finishes on 2027-07-05, 3 working days after the requested finish of 2027-06-30. The project is red until this is decided: move the date, add resources or time, or cut scope."
    );
    expect(en[1].text).toBe(
      'Change request #4 "Quarterly review" is waiting for a decision (finish 5 working days later).'
    );
    expect(en[2].text).toBe(
      'Change request #5 "Quarterly review" is waiting for a decision (finish unchanged).'
    );
    expect(en[3].text).toBe(
      'Change request #6 "Quarterly review" is waiting for a decision (finish 1 working day earlier).'
    );
    en.forEach((d, i) => {
      expect(ar[i].ref, d.text).toBe(d.ref);
      const arabic = ar[i].text;
      expect(arabic).toMatch(/[ء-ي]/);
      expect(leftoverEnglish(arabic, NAMES), arabic).toEqual([]);
      // the figures a sentence can carry are kept (a blocker of a kind with no figure of its own says its kind instead)
      if (
        !["BASELINE_BLOCKER"].includes(d.kind) ||
        /^Baseline blocker: (The plan finishes|Event at risk|The plan has \d|1\.3)/.test(d.text)
      )
        expect(figures(arabic), `${d.text}\n${arabic}`).toBe(figures(d.text));
    });
  });
  it("the overdue gate and the critical risk without an owner", () => {
    const d = decisionFacts(input({ late: undefined, changes: [], readiness: null }) as never, AR);
    expect(d.map((x) => x.kind)).toEqual(["RED_RISK_NO_OWNER", "OVERDUE_GATE"]);
    expectArabicOf({
      en: 'Critical risk "Key people leave" (score 20) has no owner. Gate 1.3 Charter Sign-off was due on 2027-04-01 and is not approved.',
      ar: d.map((x) => x.text).join(" "),
    });
  });
});
