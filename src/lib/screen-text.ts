import { comma, countOf, type L } from "@/lib/exports/lang";
import { contingencyShortText, eventAtRiskText } from "@/lib/progress/feasibility-text";
import {
  ACTION_SENTENCES,
  ACTION_SHAPES,
  ACTION_TEMPLATES,
  AI_SENTENCES,
  FOLLOW_UPS,
  LEAD_INS,
  PROVIDER_FAILURES,
  REPAIR_SENTENCES,
  REPAIR_SHAPES,
  REPAIR_TEMPLATES,
} from "@/lib/screen-sentences";
import { isValidationDefault, validationText } from "@/lib/validation-text";

/**
 * Sentences that services and pure rules write in English (schedule conflicts, feasibility options, "not ready" reasons,
 * notes after a progress update, why a change request cannot be raised or approved, plan validation), said again in the
 * reader's language. Those functions do not know who is reading, so a screen passes what it was given through here: a
 * fixed sentence is looked up, a sentence with names or figures is read back by its shape and written again with the same
 * names and figures. English, and any sentence whose shape is not known, comes back exactly as it was.
 *
 * What a server action answers with, "saved" messages and the progress lines of a generation are listed in
 * `screen-sentences.ts` and said again here too: a server action passes its answer through `forReader`
 * (src/server/reader-language.ts), a page its "saved" or "error" text through `screenText`, the generation route each
 * line of its stream through `screenLine`.
 *
 * Pure and small: screens (also in the browser) use it. A new sentence in one of those rules needs its shape here and its
 * Arabic in `labels-ar.ts`; `tests/unit/i18n/screen-text.test.ts` makes the real sentences with the real functions and
 * fails if one is not recognised.
 */
interface Rule {
  re: RegExp;
  say: (m: RegExpMatchArray, L: L) => string;
  /** The group that holds another sentence, when the rule wraps one (that one must be known too). */
  inner?: number;
}

const SLOT = /\{(\w+)\}/;
const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;

/** A sentence whose words never vary: the rule that reads it back is made from the sentence itself. */
function shapeOf(template: string): Rule {
  const names: string[] = [];
  const source = template
    .split(SLOT)
    .map((part, i) => {
      // `split` with one capturing group: the odd parts are the names of the slots.
      if (i % 2 === 0) return part.replace(REGEX_SPECIALS, "\\$&");
      names.push(part);
      return "(.+)";
    })
    .join("");
  return {
    re: new RegExp(`^${source}$`),
    say: (m, L) => L(template, Object.fromEntries(names.map((name, i) => [name, m[i + 1]]))),
  };
}
const SHAPES: readonly Rule[] = [...ACTION_SHAPES, ...REPAIR_SHAPES].map(shapeOf);

const workingDays = (L: L, n: string | number) => countOf(L, Number(n), "working day");

/** Sentences with nothing to fill in. Each is the key of its Arabic. */
export const FIXED_SENTENCES: readonly string[] = [
  // feasibility options: title, description, risk note (src/lib/scheduler/options.ts, src/server/schedule.ts)
  "Reduce contingency to fit",
  "Keep the plan and the date, and set aside only as much contingency as the time you have allows.",
  "Less room for delay: the preparation is in time, but a slip in it will reach the event's first day sooner.",
  "Start earlier",
  "Begin work earlier than the earliest start you gave, so the preparation has the time it needs.",
  "Only possible if the team, the budget and the approvals really are available earlier. Confirm this before applying.",
  "Extend the finish date",
  "Keep the scope and the plan as they are and move the finish date to when the schedule actually finishes.",
  "The project ends later than requested. Check that the later date still works for the business.",
  "Increase parallelization",
  "Let selected tasks on the critical path start while the task before them is half done, instead of waiting for it to finish.",
  "Overlapping work needs the team to start before the earlier task is complete. Check the tasks really can overlap; rework risk goes up.",
  "Reduce scope",
  "Leave out selected critical-path work that is not a standard PMBOK item, to be done later or not at all.",
  "Removes deliverables from this project. Agree the cut with the sponsor before applying; the activities are deleted from the plan.",
  "Add resources",
  "Shorten selected critical-path tasks by putting more people on them.",
  "More people cost more and add coordination overhead; shorter tasks rarely scale perfectly. Check the budget and availability.",
  "Remove the buffer",
  "Drop the contingency time that is built into the schedule before the approval gates.",
  "Drop the contingency time that is held in the schedule before Go-Live Approval.",
  "There is no contingency left: any delay moves the finish date. This is the riskiest way to make the date.",
  "Move the event later",
  "Everything fixed to the event date (venue, speakers, bookings, invitations) has to move with it.",
  // why there is no schedule yet (src/server/schedule.ts, src/server/baseline.ts)
  "Set the earliest start and the event dates in the timeline step first.",
  "The plan has no activities yet. Generate the work breakdown first.",
  "The organization has no working calendar.",
  "There is no schedule yet.",
  "The plan cannot be scheduled",
  // progress updates (src/lib/progress/rules.ts)
  "100% complete, so the status is Done.",
  "Done work is 100% complete.",
  "Work has been done, so the status is In progress.",
  "Choose a status.",
  "Percent complete must be a whole number from 0 to 100.",
  "A milestone or gate is either done (100%) or not (0%).",
  "A milestone or gate is either done or not started.",
  "The finish cannot be before the start.",
  // change control: who may raise or decide (src/server/change-control.ts)
  "Change control starts once the project has a baseline. Until then, edit the plan in the wizard.",
  "Only people who can edit the project can raise a change request.",
  "Only the project sponsor or an Org Admin can decide a change request.",
  "You raised this request, so someone else has to approve it.",
  "Needs a refresh by the person who raised it.",
];
const FIXED = new Set([
  ...FIXED_SENTENCES,
  ...ACTION_SENTENCES,
  ...REPAIR_SENTENCES,
  ...AI_SENTENCES,
]);

/** What is wrong with one activity of a plan (src/lib/plan/ops.ts): the words after "<code> <name>: ". */
export const PLAN_ISSUE_REASONS: readonly string[] = [
  "workstream does not exist",
  "parent does not exist",
  "parent is in a different workstream",
  "parent chain loops",
  "durations must satisfy optimistic <= most likely <= pessimistic",
  "a milestone must have zero duration",
  "an approval gate must be a milestone",
  "a task needs a duration above zero (or mark it as a milestone)",
  "summary activity has its own dependencies; its dates come from its children",
  "depends on itself",
  "predecessor does not exist",
  "duplicate dependency",
  "no suggested owner role",
];
const ISSUE_REASONS = new Set(PLAN_ISSUE_REASONS);

/** The sentences with names or figures in them, as they are written again. Each is the key of its Arabic. */
export const TEMPLATES = {
  planNeeds:
    "The plan needs {needed} working days but the window has {window}: it would finish on {finish}, {late} after {requested}.",
  negativeEvent: "{count} with negative float: they cannot be finished in time for the event.",
  negativeFinish:
    "{count} with negative float: they cannot be finished by the requested finish date.",
  slipped: '"{name}" slipped {days}, from {before} to {after}.',
  startMoved: "The requested start is not a working day, so work begins on {day}.",
  blockedByLink:
    '"{name}" cannot start on {asked}: it follows "{pred}" ({link}), so the earliest start is {earliest}. Change or remove that link to start earlier.',
  blocked: '"{name}" cannot start on {asked}: the earliest start is {earliest}.',
  halfDone: 'Start "{name}" when "{pred}" is half done ({half} of {all} days)',
  defer: 'Defer "{name}" ({days})',
  shorten: 'Shorten "{name}" from {from} to {to} days',
  startOn: "Start on {day} ({n} calendar days before the earliest start)",
  reduceBuffer: "Reduce the buffer from {from}% to {to}% ({a} to {b} working days)",
  moveFinish: "Move the finish date to {day}",
  removeBuffer: "Remove the {pct}% buffer ({days})",
  moveEvent: "Move the event to {start} - {finish} ({n} calendar days later)",
  moveEventAbout:
    "Keep the plan as it is and move the event to the earliest date that fits: {start} - {finish}, {n} calendar days later.",
  float: "Float: {n} working days",
  bufferBefore: "Includes {n} buffer days before it",
  missingStandard: "Required PMBOK item is missing ({key})",
} as const;

const RULES: readonly Rule[] = [
  // ---- schedule conflicts (src/lib/scheduler/replan.ts, reschedule.ts)
  {
    re: /^Event at risk: preparation finishes (\d+) working days? after Event Day 1\.$/,
    say: (m, L) => eventAtRiskText(Number(m[1]), L),
  },
  {
    re: /^Ready in time with (\d+) working days? to spare, but the contingency needs (\d+)\. Short by (\d+)\.$/,
    say: (m, L) =>
      contingencyShortText(
        { spareDays: Number(m[1]), neededDays: Number(m[2]), shortDays: Number(m[3]) },
        L
      ),
  },
  {
    re: /^The plan needs (\d+) working days but the window has (\d+): it would finish on (\S+), (\d+) working days? after (\S+)\.$/,
    say: (m, L) =>
      L(TEMPLATES.planNeeds, {
        needed: m[1],
        window: m[2],
        finish: m[3],
        late: workingDays(L, m[4]),
        requested: m[5],
      }),
  },
  {
    re: /^(\d+) activit(?:y has|ies have) negative float: they cannot be finished in time for the event\.$/,
    say: (m, L) =>
      L(TEMPLATES.negativeEvent, { count: countOf(L, Number(m[1]), "activity", "activities") }),
  },
  {
    re: /^(\d+) activit(?:y has|ies have) negative float: they cannot be finished by the requested finish date\.$/,
    say: (m, L) =>
      L(TEMPLATES.negativeFinish, { count: countOf(L, Number(m[1]), "activity", "activities") }),
  },
  {
    re: /^"(.+)" slipped (\d+) working days?, from (\S+) to (\S+)\.$/,
    say: (m, L) =>
      L(TEMPLATES.slipped, {
        name: m[1],
        days: workingDays(L, m[2]),
        before: m[3],
        after: m[4],
      }),
  },
  {
    re: /^The requested start is not a working day, so work begins on (\S+)\.$/,
    say: (m, L) => L(TEMPLATES.startMoved, { day: m[1] }),
  },
  {
    re: /^"(.+)" cannot start on (\S+): it follows "(.+)" \(((?:FS|SS|FF|SF)(?: [+-]\d+d)?)\), so the earliest start is (\S+)\. Change or remove that link to start earlier\.$/,
    say: (m, L) =>
      L(TEMPLATES.blockedByLink, {
        name: m[1],
        asked: m[2],
        pred: m[3],
        link: m[4],
        earliest: m[5],
      }),
  },
  {
    re: /^"(.+)" cannot start on (\S+): the earliest start is (\S+)\.$/,
    say: (m, L) => L(TEMPLATES.blocked, { name: m[1], asked: m[2], earliest: m[3] }),
  },
  // ---- feasibility options: the changes they propose (src/lib/scheduler/options.ts, src/server/schedule.ts)
  {
    re: /^Start "(.+)" when "(.+)" is half done \((\d+) of (\d+) days\)$/,
    say: (m, L) => L(TEMPLATES.halfDone, { name: m[1], pred: m[2], half: m[3], all: m[4] }),
  },
  {
    re: /^Defer "(.+)" \((\d+) working days?\)$/,
    say: (m, L) => L(TEMPLATES.defer, { name: m[1], days: workingDays(L, m[2]) }),
  },
  {
    re: /^Shorten "(.+)" from (\d+) to (\d+) days$/,
    say: (m, L) => L(TEMPLATES.shorten, { name: m[1], from: m[2], to: m[3] }),
  },
  {
    re: /^Start on (\S+) \((\d+) calendar days? before the earliest start\)$/,
    say: (m, L) => L(TEMPLATES.startOn, { day: m[1], n: m[2] }),
  },
  {
    re: /^Reduce the buffer from ([\d.]+)% to ([\d.]+)% \((\d+) to (\d+) working days\)$/,
    say: (m, L) => L(TEMPLATES.reduceBuffer, { from: m[1], to: m[2], a: m[3], b: m[4] }),
  },
  {
    re: /^Move the finish date to (\S+)$/,
    say: (m, L) => L(TEMPLATES.moveFinish, { day: m[1] }),
  },
  {
    re: /^Remove the ([\d.]+)% buffer \((\d+) working days\)$/,
    say: (m, L) => L(TEMPLATES.removeBuffer, { pct: m[1], days: workingDays(L, m[2]) }),
  },
  {
    re: /^Move the event to (\S+) - (\S+) \((\d+) calendar days later\)$/,
    say: (m, L) => L(TEMPLATES.moveEvent, { start: m[1], finish: m[2], n: m[3] }),
  },
  {
    re: /^Keep the plan as it is and move the event to the earliest date that fits: (\S+) - (\S+), (\d+) calendar days later\.$/,
    say: (m, L) => L(TEMPLATES.moveEventAbout, { start: m[1], finish: m[2], n: m[3] }),
  },
  // ---- the Step 6 chart's tooltip (src/server/schedule.ts)
  {
    re: /^Float: (-?\d+) working days?$/,
    say: (m, L) => L(TEMPLATES.float, { n: m[1] }),
  },
  {
    re: /^Includes (\d+) buffer days? before it$/,
    say: (m, L) => L(TEMPLATES.bufferBefore, { n: m[1] }),
  },
  // ---- plan validation (src/lib/plan/ops.ts)
  {
    re: /^Required PMBOK item is missing \((.+)\)$/,
    say: (m, L) => L(TEMPLATES.missingStandard, { key: m[1] }),
  },
  // ---- change control: what is wrong with one change of a request (src/lib/change/ops.ts, governance.ts)
  {
    re: /^Change (\d+): (.+)$/,
    say: (m, L) => L(ACTION_TEMPLATES.change, { n: m[1], what: screenText(m[2], L) }),
    inner: 2,
  },
  {
    re: /^The plan would have errors: (.+)$/,
    say: (m, L) => L(ACTION_TEMPLATES.planErrors, { issues: screenText(m[1], L) }),
  },
  // ---- a change that is refused for what one of its fields holds (src/lib/change/ops.ts)
  {
    re: /^(.+) \(change (\d+)\)$/,
    say: (m, L) => L(ACTION_TEMPLATES.inChange, { what: screenText(m[1], L), n: m[2] }),
    inner: 1,
  },
  // ---- a template file that is refused: what is wrong with it is said again, the field's path is kept
  {
    re: /^Invalid template: (.+)$/,
    say: (m, L) => L(ACTION_TEMPLATES.invalidTemplate, { details: screenText(m[1], L) }),
  },
  // ---- repair notes (src/lib/templates/tailor.ts, src/server/change-control.ts)
  {
    re: /^Changes: ((?:\d+ (?:renamed|re-timed|removed|added))(?:, \d+ (?:renamed|re-timed|removed|added))*)\.$/,
    say: (m, L) =>
      L(REPAIR_TEMPLATES.changes, {
        list: m[1]
          .split(", ")
          .map((part) => {
            const [n, what] = part.split(" ");
            const template =
              what === "renamed"
                ? REPAIR_TEMPLATES.renamed
                : what === "re-timed"
                  ? REPAIR_TEMPLATES.retimed
                  : what === "removed"
                    ? REPAIR_TEMPLATES.removed
                    : REPAIR_TEMPLATES.added;
            return L(template, { n });
          })
          .join(comma(L)),
      }),
  },
  {
    re: /^(.+): Responsible (.+), Accountable (.+) \(filled in from the default RACI\)\.$/,
    say: (m, L) =>
      L(REPAIR_TEMPLATES.raciFilled, {
        item: m[1],
        responsible: m[2] === REPAIR_TEMPLATES.nobody ? L(REPAIR_TEMPLATES.nobody) : m[2],
        accountable: m[3] === REPAIR_TEMPLATES.nobody ? L(REPAIR_TEMPLATES.nobody) : m[3],
      }),
  },
  // ---- a provider that failed a connection test: our sentence, then what it said, which stays as it was received
  // (`failureSentence`). The provider's words may run over several lines.
  ...Object.values(PROVIDER_FAILURES).map((template) => ({
    re: new RegExp(
      `^${template
        .split("{details}")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("([\\s\\S]+)")}$`
    ),
    say: (m: RegExpMatchArray, L: L) => L(template, { details: m[1] }),
  })),
  // ---- what stops a baseline or an approval (src/server/baseline.ts, change-control.ts)
  {
    re: /^The baseline cannot be set yet: (\d+) things? to fix\.$/,
    say: (m, L) =>
      L(ACTION_TEMPLATES.baselineBlocked, { things: countOf(L, Number(m[1]), "thing") }),
  },
  {
    re: /^The change cannot be approved yet: (\d+) things? to fix\.$/,
    say: (m, L) => L(ACTION_TEMPLATES.changeBlocked, { things: countOf(L, Number(m[1]), "thing") }),
  },
];

/** "<code> <name>: <what is wrong>" (plan validation): where the reason starts, or -1. */
function issueReasonAt(text: string): number {
  const colon = text.lastIndexOf(": ");
  return colon > 0 && ISSUE_REASONS.has(text.slice(colon + 2)) ? colon : -1;
}

/**
 * A sentence written by a service or a rule, in the reader's language. English and unknown shapes come back unchanged.
 */
export function screenText(text: string, L: L): string {
  if (L.lang === "en") return text;
  if (FIXED.has(text)) return L(text);
  // Two sentences in one: each is said again on its own.
  const after = followUpOf(text);
  if (after) return `${screenText(text.slice(0, -after.length - 1), L)} ${L(after)}`;
  const before = leadInOf(text);
  if (before) return `${L(before)} ${screenText(text.slice(before.length + 1), L)}`;
  for (const rule of ALL_RULES) {
    const m = text.match(rule.re);
    if (m) return rule.say(m, L);
  }
  // A field refused by the validation library with its own default message (no message of ours on that rule).
  const refused = validationText(text, L);
  if (refused !== null) return refused;
  // A sentence that was given a full stop ("Change 2: Give the stakeholder a name.").
  if (text.endsWith(".")) {
    const bare = text.slice(0, -1);
    if (FIXED.has(bare)) return `${L(bare)}.`;
    const bareRefused = validationText(bare, L);
    if (bareRefused !== null) return `${bareRefused}.`;
  }
  // Several validation messages in one line, each with the path of its field.
  const list = issueList(text, L);
  if (list !== null) return list;
  // The name of the activity stays; what is wrong with it is said again.
  const colon = issueReasonAt(text);
  if (colon > 0) return `${text.slice(0, colon)}: ${L(text.slice(colon + 2))}`;
  return text;
}

const FIELD_PATH = /^([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*): (.+)$/;

/**
 * "risks.0.title: <message>; risks.1.title: <message>" (what a service answers when several fields are refused): the
 * path of each field is kept, its message is said again. Null unless every part is a sentence that is known, and the
 * line really is such a list (more than one part, or a path in front).
 */
function issueList(text: string, L: L | null): string | null {
  const parts = text.split("; ");
  let listLike = parts.length > 1;
  const out: string[] = [];
  for (const part of parts) {
    const m = part.match(FIELD_PATH);
    if (m && isKnownScreenText(m[2])) {
      listLike = true;
      out.push(L ? `${m[1]}: ${screenText(m[2], L)}` : part);
    } else if (parts.length > 1 && isKnownScreenText(part))
      out.push(L ? screenText(part, L) : part);
    else return null;
  }
  return listLike ? out.join("; ") : null;
}

/** Notes of a generation or a repair (a list of sentences), each in the reader's language. */
export function screenNotes(notes: readonly string[], L: L): string[] {
  return notes.map((note) => screenText(note, L));
}

// The hand-written rules first: they are the exact ones ("Change 2: ..." wraps a sentence a looser shape would also match).
const ALL_RULES: readonly Rule[] = [...RULES, ...SHAPES];
const leadInOf = (text: string) => LEAD_INS.find((s) => text.startsWith(`${s} `));
const followUpOf = (text: string) => FOLLOW_UPS.find((s) => text.endsWith(` ${s}`));

/**
 * One line of a generation's stream (`{type, message | error | notice, ...}`) with its sentences in the reader's language.
 * Everything else on the line is passed on untouched.
 */
export function screenLine<T extends object>(line: T, L: L): T {
  if (L.lang === "en") return line;
  const out = { ...line } as Record<string, unknown>;
  for (const field of ["message", "error", "notice"] as const) {
    const value = out[field];
    if (typeof value === "string") out[field] = screenText(value, L);
  }
  return out as T;
}

/** The same for a line made of several sentences joined by ". " (the Step 6 chart's tooltip). */
export function screenTextParts(text: string, L: L): string {
  if (L.lang === "en") return text;
  return text
    .split(". ")
    .map((part) => screenText(part, L))
    .join(". ");
}

/** True when `screenText` knows the sentence (used by the test that walks the real sentences). */
export function isKnownScreenText(text: string): boolean {
  if (FIXED.has(text)) return true;
  const after = followUpOf(text);
  if (after) return isKnownScreenText(text.slice(0, -after.length - 1));
  const before = leadInOf(text);
  if (before) return isKnownScreenText(text.slice(before.length + 1));
  for (const rule of ALL_RULES) {
    const m = text.match(rule.re);
    if (m) return rule.inner === undefined || isKnownScreenText(m[rule.inner]);
  }
  if (isValidationDefault(text)) return true;
  if (text.endsWith(".")) {
    const bare = text.slice(0, -1);
    if (FIXED.has(bare) || isValidationDefault(bare)) return true;
  }
  if (issueList(text, null) !== null) return true;
  return issueReasonAt(text) > 0;
}
