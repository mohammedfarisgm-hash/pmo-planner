import { WorkAxis, addCalendarDays, calendarDaysBetween, type Day } from "./calendar";
import { fitToWindow, type FitInput, type FitResult } from "./fit";
import { scheduledDuration, type LinkType, type SchedActivity } from "./schedule";

/**
 * What to do when the plan does not fit its window: the five options from the spec, each with a
 * PREVIEW computed by really re-scheduling with the change applied. Pure, deterministic, no AI.
 *
 *   extend       move the finish date to when the schedule actually finishes
 *   parallelize  turn finish-to-start links on the critical path into start-to-start with a lag
 *   defer        drop critical-path work that is not a PMBOK standard item
 *   resources    shorten critical-path durations (more people or overtime)
 *   remove_buffer  drop the contingency (with a risk note)
 *
 * The engine only ever proposes changes made of REAL activities and links from the plan, so an
 * AI that ranks or filters them (it may not invent any) can never put a date or a made-up id into
 * the result. Callers re-compute options on the server before applying anything.
 */

export type OptionKind =
  | "extend"
  | "start_earlier"
  | "reduce_contingency"
  | "parallelize"
  | "defer"
  | "resources"
  | "remove_buffer";

export interface Durations {
  o: number;
  m: number;
  p: number;
}

export type OptionChange =
  | { key: string; kind: "finishDate"; to: Day; label: string }
  | { key: string; kind: "buffer"; pct: number; label: string }
  | { key: string; kind: "startDate"; to: Day; label: string }
  | {
      key: string;
      kind: "dependency";
      activityId: string;
      predecessorId: string;
      from: LinkType;
      to: LinkType;
      lagDays: number;
      label: string;
    }
  | {
      key: string;
      kind: "duration";
      activityId: string;
      from: Durations;
      to: Durations;
      label: string;
    }
  | { key: string; kind: "remove"; activityId: string; label: string };

export interface OptionPreview {
  fits: boolean;
  requiredDays: number;
  windowDays: number;
  shortfallDays: number;
  slackDays: number;
  projectedFinish: Day;
  /** The requested finish after the change (it only differs for "extend"). */
  finishDay: Day;
  /** Working days saved on the required length (0 for "extend"). */
  savedDays: number;
}

export interface FeasibilityOption {
  id: OptionKind;
  title: string;
  description: string;
  riskNote: string;
  changes: OptionChange[];
  preview: OptionPreview;
  /** True when applying all of its changes makes the plan fit. */
  resolves: boolean;
}

const MAX_STEPS: Record<"parallelize" | "defer" | "resources", number> = {
  parallelize: 8,
  defer: 10,
  resources: 10,
};
/** How much shorter "add resources" makes an activity. */
export const RESOURCE_FACTOR = 0.75;

// ---------------------------------------------------------------------------------------------
// Applying changes (pure: returns a new input)
// ---------------------------------------------------------------------------------------------

export function applyChanges(input: FitInput, changes: readonly OptionChange[]): FitInput {
  let activities: SchedActivity[] = input.activities.map((a) => ({
    ...a,
    dependencies: a.dependencies.map((d) => ({ ...d })),
  }));
  let finishDay = input.finishDay;
  let bufferPct = input.bufferPct;
  let startDay = input.startDay;
  for (const c of changes) {
    if (c.kind === "finishDate") finishDay = c.to;
    else if (c.kind === "buffer") bufferPct = c.pct;
    else if (c.kind === "startDate") startDay = c.to;
    else if (c.kind === "dependency") {
      const x = activities.find((a) => a.id === c.activityId);
      const d = x?.dependencies.find((dep) => dep.predecessorId === c.predecessorId);
      if (d) {
        d.type = c.to;
        d.lagDays = c.lagDays;
      }
    } else if (c.kind === "duration") {
      const a = activities.find((x) => x.id === c.activityId);
      if (a) {
        a.durationO = c.to.o;
        a.durationM = c.to.m;
        a.durationP = c.to.p;
      }
    } else if (c.kind === "remove") {
      const gone = activities.find((a) => a.id === c.activityId);
      if (!gone) continue;
      activities = activities
        .filter((a) => a.id !== gone.id)
        .map((a) => {
          if (!a.dependencies.some((d) => d.predecessorId === gone.id)) return a;
          const kept = a.dependencies.filter((d) => d.predecessorId !== gone.id);
          // Keep the flow: if the removed work was all that held this activity back, it now waits
          // for whatever the removed work waited for.
          if (kept.length === 0)
            for (const p of gone.dependencies)
              kept.push({ predecessorId: p.predecessorId, type: "FS", lagDays: 0 });
          return { ...a, dependencies: kept };
        });
    }
  }
  return { ...input, activities, finishDay, bufferPct, startDay };
}

function previewOf(
  base: FitResult,
  input: FitInput,
  changes: readonly OptionChange[]
): OptionPreview {
  const next = fitToWindow(applyChanges(input, changes));
  const f = next.feasibility;
  return {
    fits: f.fits,
    requiredDays: f.requiredDays,
    windowDays: f.windowDays,
    shortfallDays: f.shortfallDays,
    slackDays: f.slackDays,
    projectedFinish: f.projectedFinish,
    finishDay: f.requestedFinish,
    savedDays: Math.max(0, base.feasibility.requiredDays - f.requiredDays),
  };
}

// ---------------------------------------------------------------------------------------------
// Candidates (single changes the engine is willing to propose)
// ---------------------------------------------------------------------------------------------

const label = (a: Pick<SchedActivity, "wbsCode" | "name">) => `${a.wbsCode} ${a.name}`.trim();

function leafSet(input: FitInput): Set<string> {
  const parents = new Set(input.activities.map((a) => a.parentId).filter((v): v is string => !!v));
  return new Set(input.activities.filter((a) => !parents.has(a.id)).map((a) => a.id));
}

/** FS links between two critical leaves where the predecessor is long enough to overlap with. */
export function parallelizeCandidates(input: FitInput, fit: FitResult): OptionChange[] {
  const leaves = leafSet(input);
  const byId = new Map(input.activities.map((a) => [a.id, a]));
  const out: OptionChange[] = [];
  for (const x of input.activities) {
    if (!leaves.has(x.id) || x.isGate || x.isMilestone || !fit.schedule.byId[x.id]?.isCritical)
      continue;
    if (scheduledDuration(x, input.basis) < 1) continue;
    for (const d of x.dependencies) {
      const p = byId.get(d.predecessorId);
      if (d.type !== "FS" || !p || !leaves.has(p.id) || p.isGate || p.isMilestone) continue;
      if (!fit.schedule.byId[p.id]?.isCritical) continue;
      const pd = scheduledDuration(p, input.basis);
      if (pd < 2) continue;
      out.push({
        key: `dependency:${x.id}:${p.id}`,
        kind: "dependency",
        activityId: x.id,
        predecessorId: p.id,
        from: "FS",
        to: "SS",
        lagDays: Math.floor(pd / 2),
        label: `Start "${label(x)}" when "${label(p)}" is half done (${Math.floor(pd / 2)} of ${pd} days)`,
      });
    }
  }
  return out;
}

/** Critical, non-standard work that could be left out. Never the last child of a group. */
export function deferCandidates(input: FitInput, fit: FitResult): OptionChange[] {
  const leaves = leafSet(input);
  const siblings = new Map<string, number>();
  for (const a of input.activities)
    if (a.parentId) siblings.set(a.parentId, (siblings.get(a.parentId) ?? 0) + 1);
  const out: OptionChange[] = [];
  for (const a of input.activities) {
    if (!leaves.has(a.id) || a.protected || a.isGate || a.isMilestone) continue;
    if (!fit.schedule.byId[a.id]?.isCritical) continue;
    const d = scheduledDuration(a, input.basis);
    if (d < 1) continue;
    if (a.parentId && (siblings.get(a.parentId) ?? 0) <= 1) continue;
    out.push({
      key: `remove:${a.id}`,
      kind: "remove",
      activityId: a.id,
      label: `Defer "${label(a)}" (${d} working day${d === 1 ? "" : "s"})`,
    });
  }
  return out;
}

/** Critical activities long enough to be shortened by adding people. */
export function resourceCandidates(input: FitInput, fit: FitResult): OptionChange[] {
  const leaves = leafSet(input);
  const out: OptionChange[] = [];
  for (const a of input.activities) {
    if (!leaves.has(a.id) || a.isGate || a.isMilestone || !fit.schedule.byId[a.id]?.isCritical)
      continue;
    const m = Math.max(1, Math.round(a.durationM * RESOURCE_FACTOR));
    const to: Durations = {
      m,
      o: Math.min(Math.round(a.durationO * RESOURCE_FACTOR), m),
      p: Math.max(Math.round(a.durationP * RESOURCE_FACTOR), m),
    };
    if (to.m >= a.durationM) continue; // nothing to gain
    out.push({
      key: `duration:${a.id}`,
      kind: "duration",
      activityId: a.id,
      from: { o: a.durationO, m: a.durationM, p: a.durationP },
      to,
      label: `Shorten "${label(a)}" from ${a.durationM} to ${to.m} days`,
    });
  }
  return out;
}

/**
 * Greedy: repeatedly apply the single change that saves the most working days, until the plan
 * fits or nothing helps any more. Ties go to the candidate listed first (plan order), so the
 * result is deterministic.
 */
function greedy(
  input: FitInput,
  fit: FitResult,
  candidates: (i: FitInput, f: FitResult) => OptionChange[],
  maxSteps: number
): OptionChange[] {
  const chosen: OptionChange[] = [];
  let cur = input;
  let curFit = fit;
  for (let step = 0; step < maxSteps && !curFit.feasibility.fits; step++) {
    let best: { c: OptionChange; fit: FitResult; saving: number } | null = null;
    for (const c of candidates(cur, curFit)) {
      // Each task or link is changed at most once: shortening one task again and again is not a plan.
      if (chosen.some((x) => x.key === c.key)) continue;
      const next = fitToWindow(applyChanges(cur, [c]));
      const saving = curFit.feasibility.requiredDays - next.feasibility.requiredDays;
      if (saving > 0 && (!best || saving > best.saving)) best = { c, fit: next, saving };
    }
    if (!best) break;
    chosen.push(best.c);
    cur = applyChanges(cur, [best.c]);
    curFit = best.fit;
  }
  return chosen;
}

// ---------------------------------------------------------------------------------------------
// The options
// ---------------------------------------------------------------------------------------------

/** The furthest back "start earlier" looks, in calendar days. */
const MAX_EARLIER_DAYS = 365;

/**
 * The smallest move of the start, in calendar days earlier than the earliest start given, after which the plan
 * fits. Starting earlier only ever helps, so a binary search finds it. Null when even a year earlier does not.
 */
export function startEarlierChange(input: FitInput): OptionChange | null {
  // Nothing can start in the past: the search stops at the earliest day work can begin (today), if one is given.
  const room = input.earliestPossibleStart
    ? Math.min(MAX_EARLIER_DAYS, calendarDaysBetween(input.earliestPossibleStart, input.startDay))
    : MAX_EARLIER_DAYS;
  if (room < 1) return null;
  const fitsAt = (days: number) =>
    fitToWindow({ ...input, startDay: addCalendarDays(input.startDay, -days) }).feasibility.fits;
  if (!fitsAt(room)) return null;
  let lo = 1;
  let hi = room;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fitsAt(mid)) hi = mid;
    else lo = mid + 1;
  }
  // The day work really begins: a start on a weekend day or a holiday means the first working day after it.
  const to = new WorkAxis(input.calendar, addCalendarDays(input.startDay, -lo)).first;
  return {
    key: "startDate",
    kind: "startDate",
    to,
    label: `Start on ${to} (${lo} calendar day${lo === 1 ? "" : "s"} before the earliest start)`,
  };
}

/**
 * When the preparation is in time but the contingency does not fully fit: the largest buffer (in steps of half a percent)
 * that does fit, as a change of the buffer. Null when none above zero does (removing the buffer is its own option).
 */
export function reduceContingencyChange(input: FitInput, fit: FitResult): OptionChange | null {
  const f = fit.feasibility;
  if (!f.bareFits || f.fits || input.bufferPct <= 0) return null;
  for (let pct = Math.floor(input.bufferPct * 2) / 2 - 0.5; pct > 0; pct -= 0.5) {
    const trial = fitToWindow({ ...input, bufferPct: pct });
    if (trial.feasibility.fits)
      return {
        key: "buffer",
        kind: "buffer",
        pct,
        label: `Reduce the buffer from ${input.bufferPct}% to ${pct}% (${f.contingencyDays} to ${trial.feasibility.contingencyDays} working days)`,
      };
  }
  return null;
}

/** The words of each kind of option (exported for the test that keeps their Arabic in step). */
export const OPTION_TEXT: Record<
  OptionKind,
  { title: string; description: string; riskNote: string }
> = {
  reduce_contingency: {
    title: "Reduce contingency to fit",
    description:
      "Keep the plan and the date, and set aside only as much contingency as the time you have allows.",
    riskNote:
      "Less room for delay: the preparation is in time, but a slip in it will reach the event's first day sooner.",
  },
  start_earlier: {
    title: "Start earlier",
    description:
      "Begin work earlier than the earliest start you gave, so the preparation has the time it needs.",
    riskNote:
      "Only possible if the team, the budget and the approvals really are available earlier. Confirm this before applying.",
  },
  extend: {
    title: "Extend the finish date",
    description:
      "Keep the scope and the plan as they are and move the finish date to when the schedule actually finishes.",
    riskNote:
      "The project ends later than requested. Check that the later date still works for the business.",
  },
  parallelize: {
    title: "Increase parallelization",
    description:
      "Let selected tasks on the critical path start while the task before them is half done, instead of waiting for it to finish.",
    riskNote:
      "Overlapping work needs the team to start before the earlier task is complete. Check the tasks really can overlap; rework risk goes up.",
  },
  defer: {
    title: "Reduce scope",
    description:
      "Leave out selected critical-path work that is not a standard PMBOK item, to be done later or not at all.",
    riskNote:
      "Removes deliverables from this project. Agree the cut with the sponsor before applying; the activities are deleted from the plan.",
  },
  resources: {
    title: "Add resources",
    description: "Shorten selected critical-path tasks by putting more people on them.",
    riskNote:
      "More people cost more and add coordination overhead; shorter tasks rarely scale perfectly. Check the budget and availability.",
  },
  remove_buffer: {
    title: "Remove the buffer",
    description:
      "Drop the contingency time that is built into the schedule before the approval gates.",
    riskNote:
      "There is no contingency left: any delay moves the finish date. This is the riskiest way to make the date.",
  },
};

/** The same option for a plan that holds its whole contingency in front of Go-Live Approval (`holdsContingency`). */
export const REMOVE_RESERVE_DESCRIPTION =
  "Drop the contingency time that is held in the schedule before Go-Live Approval.";

function make(
  id: OptionKind,
  input: FitInput,
  fit: FitResult,
  changes: OptionChange[]
): FeasibilityOption | null {
  if (changes.length === 0) return null;
  const preview = previewOf(fit, input, changes);
  const text = OPTION_TEXT[id];
  // Where the contingency that would be dropped is: before Go-Live Approval when the plan holds it there.
  const description =
    id === "remove_buffer" && holdsReserve(input, fit)
      ? REMOVE_RESERVE_DESCRIPTION
      : text.description;
  return { id, ...text, description, changes, preview, resolves: preview.fits };
}

/** The plan's contingency is one reserve in front of its marked gate (see `SchedActivity.holdsContingency`). */
const holdsReserve = (input: FitInput, fit: FitResult) =>
  input.activities.some((a) => a.holdsContingency && (fit.bufferBefore[a.id] ?? 0) > 0);

/** Builds one option from an explicit list of changes (used to preview a user's or an AI's selection). */
export function buildOptionFromChanges(
  id: OptionKind,
  input: FitInput,
  fit: FitResult,
  changes: OptionChange[]
): FeasibilityOption | null {
  return make(id, input, fit, changes);
}

/**
 * The options for a plan that does not fit, in the spec's order. Empty when the plan fits.
 * Options that would change nothing are left out.
 */
export function buildOptions(input: FitInput, fit: FitResult): FeasibilityOption[] {
  const f = fit.feasibility;
  if (f.fits) return [];
  const list: (FeasibilityOption | null)[] = [
    make("extend", input, fit, [
      {
        key: "finishDate",
        kind: "finishDate",
        to: f.projectedFinish,
        label: `Move the finish date to ${f.projectedFinish}`,
      },
    ]),
    ((c) => (c ? make("start_earlier", input, fit, [c]) : null))(startEarlierChange(input)),
    ((c) => (c ? make("reduce_contingency", input, fit, [c]) : null))(
      reduceContingencyChange(input, fit)
    ),
    make(
      "parallelize",
      input,
      fit,
      greedy(input, fit, parallelizeCandidates, MAX_STEPS.parallelize)
    ),
    make("defer", input, fit, greedy(input, fit, deferCandidates, MAX_STEPS.defer)),
    make("resources", input, fit, greedy(input, fit, resourceCandidates, MAX_STEPS.resources)),
    input.bufferPct > 0 && f.bufferDays > 0
      ? make("remove_buffer", input, fit, [
          {
            key: "buffer",
            kind: "buffer",
            pct: 0,
            label: `Remove the ${input.bufferPct}% buffer (${f.bufferDays} working days)`,
          },
        ])
      : null,
  ];
  return list.filter((o): o is FeasibilityOption => o !== null);
}
