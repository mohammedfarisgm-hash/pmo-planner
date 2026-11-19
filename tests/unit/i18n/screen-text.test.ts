import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  WorkAxis,
  buildOptions,
  createCalendar,
  fitToWindow,
  proposeReschedule,
  type FitInput,
  type PlanScheduleInput,
  type SchedActivity,
} from "@/lib/scheduler";
import { OPTION_TEXT } from "@/lib/scheduler/options";
import { labeller } from "@/lib/exports/lang";
import { LABELS_AR } from "@/lib/exports/labels-ar";
import { validatePlan } from "@/lib/plan/ops";
import type { Plan } from "@/lib/plan/types";
import { normalizeProgress } from "@/lib/progress/rules";
import {
  FIXED_SENTENCES,
  PLAN_ISSUE_REASONS,
  TEMPLATES,
  isKnownScreenText,
  screenText,
  screenTextParts,
} from "@/lib/screen-text";
import { a, dep, gate, ms } from "../../helpers/sched";
import { countsAsDigits } from "../../helpers/export-text";

/**
 * Sentences that services and rules write in English, said again on an Arabic screen (`src/lib/screen-text.ts`). The real
 * sentences are made here with the real functions: a rule that changes its wording fails this file until the shape and its
 * Arabic follow.
 */
const AR = labeller("ar");
const EN = labeller("en");
const ARABIC = /[؀-ۿ]/;
/** A Latin word of three letters or more, once quoted names and the few words that stay Latin are taken out. */
const latinLeft = (text: string) =>
  text
    .replace(/"[^"]*"/g, " ")
    .replace(/\bPMBOK\b|\bRACI\b/g, " ")
    .match(/[A-Za-z]{3,}/g);
const src = (path: string) => readFileSync(path, "utf8");

const cal = createCalendar();
const START = "2027-03-07";
const axis = new WorkAxis(cal, START);

function expectArabic(sentence: string, names: string[] = []) {
  expect(isKnownScreenText(sentence), `not recognised: ${sentence}`).toBe(true);
  expect(screenText(sentence, EN)).toBe(sentence);
  let arabic = screenText(sentence, AR);
  expect(arabic, sentence).toMatch(ARABIC);
  // Every figure and date of the English sentence is in the Arabic one (Arabic writes a count of one or two as a word).
  const readable = countsAsDigits(arabic);
  for (const figure of sentence
    .replace(/"[^"]*"/g, " ")
    .replace(/Event Day 1/g, " ")
    .match(/\d[\d.-]*\d|\d/g) ?? [])
    expect(readable, `${sentence} -> ${arabic}`).toContain(figure);
  for (const name of names) {
    expect(arabic, sentence).toContain(name);
    arabic = arabic.split(name).join(" ");
  }
  expect(latinLeft(arabic), `${sentence} -> ${arabic}`).toBeNull();
}

describe("feasibility options", () => {
  const gated = (): SchedActivity[] => [
    a("T1", 10),
    gate("G1", [dep("T1")]),
    a("T2", 10, [dep("G1")]),
    gate("G2", [dep("T2")]),
    a("T3", 10, [dep("G2")]),
    gate("G3", [dep("T3")]),
  ];
  const input: FitInput = {
    activities: gated(),
    calendar: cal,
    startDay: START,
    finishDay: axis.dayAt(24), // the plan needs 30 working days and its buffer
    bufferPct: 10,
    basis: "MOST_LIKELY",
  };
  const options = buildOptions(input, fitToWindow(input));

  it("every title, description and risk note of every kind of option has its Arabic", () => {
    for (const text of Object.values(OPTION_TEXT))
      for (const sentence of [text.title, text.description, text.riskNote]) {
        expect(FIXED_SENTENCES, sentence).toContain(sentence);
        expectArabic(sentence);
      }
  });

  it("the options of a plan that does not fit, with the changes they propose", () => {
    expect(options.length).toBeGreaterThanOrEqual(3);
    const labels = options.flatMap((o) => o.changes.map((c) => c.label));
    expect(labels.length).toBeGreaterThanOrEqual(3);
    for (const o of options) for (const s of [o.title, o.description, o.riskNote]) expectArabic(s);
    for (const label of labels)
      expectArabic(
        label,
        ["T1", "T2", "T3"].filter((n) => label.includes(n))
      );
  });

  it("the changes this small plan does not produce are still the sentences the code writes", () => {
    const optionsSrc = src("src/lib/scheduler/options.ts");
    const scheduleSrc = src("src/server/schedule.ts");
    // The words of each template literal, as written in the code (figures are filled in below).
    expect(optionsSrc).toContain('calendar day${lo === 1 ? "" : "s"} before the earliest start)`');
    expect(optionsSrc).toContain("label: `Reduce the buffer from ${input.bufferPct}% to ${pct}% (");
    expect(scheduleSrc).toContain(
      "const label = `Move the event to ${moved.start} - ${moved.finish} ("
    );
    expect(scheduleSrc).toContain(
      "description: `Keep the plan as it is and move the event to the earliest date that fits: "
    );
    for (const sentence of [
      "Start on 2027-02-28 (5 calendar days before the earliest start)",
      "Start on 2027-03-06 (1 calendar day before the earliest start)",
      "Reduce the buffer from 10% to 4.5% (6 to 3 working days)",
      "Move the event to 2027-06-10 - 2027-06-12 (7 calendar days later)",
      "Keep the plan as it is and move the event to the earliest date that fits: 2027-06-10 - 2027-06-12, 7 calendar days later.",
    ])
      expectArabic(sentence);
    for (const sentence of [
      "Move the event later",
      "Everything fixed to the event date (venue, speakers, bookings, invitations) has to move with it.",
    ]) {
      expect(scheduleSrc).toContain(`"${sentence}"`);
      expectArabic(sentence);
    }
  });
});

describe("schedule conflicts", () => {
  const plan = (): SchedActivity[] => [
    a("A", 3),
    a("B", 3, [dep("A")]),
    a("C", 2),
    ms("M", [dep("B")]),
  ];
  const input = (over: Partial<PlanScheduleInput> = {}): PlanScheduleInput => ({
    activities: plan(),
    calendar: cal,
    startDay: START,
    finishDay: "2027-06-30",
    bufferPct: 0,
    basis: "MOST_LIKELY",
    ...over,
  });
  const NAMES = ["Activity A", "Activity B", "Activity C", "Milestone M", "A", "B", "C", "M"];

  it("a drag the links do not allow, a slipped milestone, a finish that no longer fits", () => {
    const blocked = proposeReschedule(input(), undefined, {
      kind: "move",
      activityId: "B",
      start: "2027-03-08",
    }).conflicts;
    const slipped = proposeReschedule(input(), undefined, {
      kind: "move",
      activityId: "B",
      start: "2027-03-21",
    }).conflicts;
    const late = proposeReschedule(input({ finishDay: "2027-03-18" }), undefined, {
      kind: "move",
      activityId: "C",
      start: "2027-03-28",
    }).conflicts;
    const all = [...blocked, ...slipped, ...late];
    expect(new Set(all.map((c) => c.kind))).toEqual(
      new Set(["dependency_blocked", "slipped_milestone", "finish_at_risk", "negative_float"])
    );
    for (const c of all)
      expectArabic(
        c.message,
        NAMES.filter((n) => c.message.includes(`"${n}`))
      );
  });

  it("the other shapes: a fixed event, one late activity, a start on a day off", () => {
    const replanSrc = src("src/lib/scheduler/replan.ts");
    expect(replanSrc).toContain(
      'negative float: they cannot be finished ${f.preparation ? "in time for the event" : "by the requested finish date"}.`'
    );
    expect(replanSrc).toContain(
      "message: `The requested start is not a working day, so work begins on ${f.startDay}.`"
    );
    for (const sentence of [
      "1 activity has negative float: they cannot be finished in time for the event.",
      "4 activities have negative float: they cannot be finished in time for the event.",
      "1 activity has negative float: they cannot be finished by the requested finish date.",
      "The requested start is not a working day, so work begins on 2027-03-07.",
      "Event at risk: preparation finishes 3 working days after Event Day 1.",
      "Ready in time with 4 working days to spare, but the contingency needs 7. Short by 3.",
    ])
      expectArabic(sentence);
  });
});

describe("fixed sentences are the ones the code still writes", () => {
  it("progress rules: every refusal and every adjustment", () => {
    const rules = src("src/lib/progress/rules.ts");
    const written = [
      ...rules.matchAll(/fail\(\s*"([^"]+)"\s*\)/g),
      ...rules.matchAll(/adjustments\.push\(\s*"([^"]+)"\s*\)/g),
    ].map((m) => m[1]);
    expect(written.length).toBeGreaterThanOrEqual(8);
    for (const sentence of written) expectArabic(sentence);
    // And through the real function: 100% with a status of "in progress" becomes Done.
    const r = normalizeProgress(
      {
        status: "IN_PROGRESS",
        percentComplete: 100,
        actualStart: "2027-04-01",
        actualFinish: null,
      },
      { today: "2027-04-12", isPoint: false } as never
    );
    if (r.ok) for (const note of r.adjustments) expectArabic(note);
  });

  it("why there is no schedule, and who may raise or decide a change request", () => {
    const where: Record<string, string> = {
      "Set the earliest start and the event dates in the timeline step first.":
        "src/server/schedule.ts",
      "The plan has no activities yet. Generate the work breakdown first.":
        "src/server/schedule.ts",
      "The organization has no working calendar.": "src/server/schedule.ts",
      "The plan cannot be scheduled": "src/server/schedule.ts",
      "There is no schedule yet.": "src/server/baseline.ts",
      "Change control starts once the project has a baseline. Until then, edit the plan in the wizard.":
        "src/server/change-control.ts",
      "Only people who can edit the project can raise a change request.":
        "src/server/change-control.ts",
      "Only the project sponsor or an Org Admin can decide a change request.":
        "src/server/change-control.ts",
      "You raised this request, so someone else has to approve it.": "src/server/change-control.ts",
      "Needs a refresh by the person who raised it.": "src/server/change-control.ts",
    };
    for (const [sentence, file] of Object.entries(where)) {
      expect(src(file), sentence).toContain(`"${sentence}"`);
      expect(FIXED_SENTENCES).toContain(sentence);
      expectArabic(sentence);
    }
  });

  it("every fixed sentence and every template has its own Arabic", () => {
    for (const key of [...FIXED_SENTENCES, ...PLAN_ISSUE_REASONS, ...Object.values(TEMPLATES)]) {
      expect(LABELS_AR[key], key).toBeTruthy();
      expect(LABELS_AR[key], key).toMatch(ARABIC);
      const named = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(named(LABELS_AR[key]), key).toEqual(named(key));
    }
  });
});

describe("plan validation", () => {
  it("what is wrong with an activity keeps its name and says the reason in Arabic", () => {
    const plan: Plan = {
      workstreams: [{ id: "w1", name: "Work", description: "" }],
      activities: [
        {
          id: "a1",
          workstreamId: "w1",
          parentId: null,
          wbsCode: "1.1",
          name: "Build",
          description: "",
          deliverable: "",
          processGroup: "EXECUTING",
          durationO: 5,
          durationM: 3,
          durationP: 4,
          effortHours: null,
          ownerRole: "",
          isMilestone: false,
          isGate: false,
          standardKey: null,
          dependencies: [
            { predecessorId: "a1", type: "FS", lagDays: 0 },
            { predecessorId: "zz", type: "FS", lagDays: 0 },
          ],
        },
        {
          id: "g1",
          workstreamId: "nowhere",
          parentId: "missing",
          wbsCode: "1.2",
          name: "Sign",
          description: "",
          deliverable: "",
          processGroup: "EXECUTING",
          durationO: 1,
          durationM: 1,
          durationP: 1,
          effortHours: null,
          ownerRole: "Owner",
          isMilestone: true,
          isGate: false,
          standardKey: null,
          dependencies: [],
        },
      ],
    } as unknown as Plan;
    const issues = validatePlan(plan, ["CHARTER"]);
    const codes = new Set(issues.map((i) => i.code));
    for (const code of [
      "DURATION_ORDER",
      "SELF_DEPENDENCY",
      "UNKNOWN_PREDECESSOR",
      "NO_OWNER",
      "UNKNOWN_WORKSTREAM",
      "UNKNOWN_PARENT",
      "MILESTONE_DURATION",
      "MISSING_STANDARD",
    ])
      expect(codes, code).toContain(code);
    for (const i of issues) {
      expectArabic(
        i.message,
        ["1.1 Build", "1.2 Sign", "CHARTER"].filter((n) => i.message.includes(n))
      );
    }
  });

  it("every reason the validation can give is in the list", () => {
    const ops = src("src/lib/plan/ops.ts");
    const written = [...ops.matchAll(/`\$\{label\}: ([^`]+)`/g)].map((m) => m[1]);
    expect(written.sort()).toEqual([...PLAN_ISSUE_REASONS].sort());
  });
});

describe("what is not a known sentence, and the chart's tooltip", () => {
  it("an unknown sentence comes back as it is, in both languages", () => {
    const odd = "Something the code has never said before.";
    expect(isKnownScreenText(odd)).toBe(false);
    expect(screenText(odd, AR)).toBe(odd);
    expect(screenText(odd, EN)).toBe(odd);
  });

  it("the tooltip of the Step 6 chart is several sentences in one line", () => {
    expect(src("src/server/schedule.ts")).toContain(
      'const parts = [`Float: ${s.totalFloat} working day${s.totalFloat === 1 ? "" : "s"}`];'
    );
    const line = "Float: 3 working days. Includes 2 buffer days before it";
    expect(screenTextParts(line, EN)).toBe(line);
    const arabic = screenTextParts(line, AR);
    expect(arabic).toContain("3");
    expect(arabic).toContain("2");
    expect(latinLeft(arabic)).toBeNull();
    expect(latinLeft(screenTextParts("Float: -1 working day", AR))).toBeNull();
    expect(screenTextParts("Float: -1 working day", AR)).toContain("-1");
  });
});
