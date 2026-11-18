import { addCalendarDays, workingDaysBetween, type Day, type WorkCalendar } from "@/lib/scheduler";
import type { ProgressStatus } from "./rules";
import { contingencyShortText, eventAtRiskText } from "./feasibility-text";
import { ENGLISH, type L } from "@/lib/exports/lang";

/**
 * Dashboard numbers. Pure; "today" is always a parameter (see `src/lib/clock.ts`), so every figure is
 * deterministic in tests.
 */

export interface TrackedActivity {
  id: string;
  wbsCode: string;
  name: string;
  parentId: string | null;
  workstreamId: string;
  isMilestone: boolean;
  isGate: boolean;
  status: ProgressStatus;
  percentComplete: number;
  /** The plan as currently accepted. */
  plannedStart: Day | null;
  plannedFinish: Day | null;
  /** The baseline's dates (null until baselined). */
  baselineStart: Day | null;
  baselineFinish: Day | null;
  assigneeId: string | null;
}

export const isLeaf = (a: TrackedActivity, all: readonly TrackedActivity[]) =>
  !all.some((x) => x.parentId === a.id);

/** Planned working days of a baselined leaf: its size for progress and earned value. */
export function baselineDuration(cal: WorkCalendar, a: TrackedActivity): number {
  if (!a.baselineStart || !a.baselineFinish || a.isMilestone || a.isGate) return 0;
  return workingDaysBetween(cal, a.baselineStart, addCalendarDays(a.baselineFinish, 1));
}

export interface EarnedValue {
  /** Planned value: the work the baseline said would be done by today, in working days. */
  pv: number;
  /** Earned value: the work actually done, in the same unit. */
  ev: number;
  /** Schedule Performance Index = EV / PV; null while nothing was planned to be done yet. */
  spi: number | null;
}

/**
 * Schedule Performance Index. The unit is baselined working days of work; milestones and gates carry no
 * weight. PV counts the baseline working days that lie BEFORE today.
 */
export function earnedValue(
  activities: readonly TrackedActivity[],
  cal: WorkCalendar,
  today: Day
): EarnedValue {
  let pv = 0;
  let ev = 0;
  for (const a of activities) {
    if (!isLeaf(a, activities)) continue;
    const w = baselineDuration(cal, a);
    if (w === 0 || !a.baselineStart) continue;
    const elapsed = today <= a.baselineStart ? 0 : workingDaysBetween(cal, a.baselineStart, today);
    pv += Math.min(w, Math.max(0, elapsed));
    ev += (w * Math.min(100, Math.max(0, a.percentComplete))) / 100;
  }
  return { pv, ev, spi: pv > 0 ? ev / pv : null };
}

export type Rag = "GREEN" | "AMBER" | "RED";

/**
 * The least planned value (baselined working days that should be done by today) at which the Schedule Performance Index
 * says anything. Two days into a project nothing has had time to be finished: an SPI of 0.00 then is no signal.
 */
export const MIN_PV_FOR_SPI = 5;

export interface RagInput {
  spi: number | null;
  /** Planned value behind the SPI (working days); left out = the SPI always counts. */
  pv?: number | null;
  /** A fixed event: the state follows the forecast against the event and the spare days, never the SPI. */
  fixedEvent?: boolean;
  /** Forecast finish and the baseline's and the requested finish dates. */
  forecastFinish: Day | null;
  baselineFinish: Day | null;
  requestedFinish: Day | null;
  /** Percentages (95 = SPI 0.95), from the organization's settings. */
  amberPct: number;
  redPct: number;
  /** Working days the preparation finishes after Event Day 1, when the event is fixed (0 or left out: in time). */
  eventAtRiskDays?: number;
  /** Preparation in time but the contingency does not fully fit: AMBER. */
  contingencyShort?: { spareDays: number; neededDays: number; shortDays: number } | null;
}

export interface RagResult {
  rag: Rag;
  reasons: string[];
}

/**
 * RED: SPI below the red threshold (and the forecast finish is NOT on the baseline), the forecast finish is after the
 * requested finish, or the event is at risk (the preparation finishes after the first day of a fixed event). A project
 * baselined late is therefore never green.
 * AMBER: SPI below the amber threshold, or a low SPI while the forecast is still on the baseline, or the forecast finish is
 * after the baseline finish, or the contingency of a fixed event does not fit.
 * GREEN otherwise.
 *
 * Three rules keep the headline honest: the SPI counts only once there is planned value to measure it on
 * (`MIN_PV_FOR_SPI`); for a fixed event it never decides the state (the forecast against the event and the spare days do);
 * and a project whose forecast is on its baseline is never called "off track" because of the SPI alone.
 */
export function ragStatus(i: RagInput, L: L = ENGLISH): RagResult {
  const red: string[] = [];
  const amber: string[] = [];
  const forecastOnBaseline =
    !!i.forecastFinish && !!i.baselineFinish && i.forecastFinish <= i.baselineFinish;
  const spiMeans =
    i.spi !== null && !i.fixedEvent && (i.pv === undefined || (i.pv ?? 0) >= MIN_PV_FOR_SPI);
  if (spiMeans && i.spi !== null) {
    const pct = Math.round(i.spi * 100);
    if (pct < i.redPct) {
      const vars = { spi: i.spi.toFixed(2), limit: (i.redPct / 100).toFixed(2) };
      // The forecast is still on the baseline: behind the plan so far, but not off track.
      if (forecastOnBaseline)
        amber.push(
          L(
            "Schedule performance is {spi} (below {limit}). The forecast finish is still on the baseline.",
            vars
          )
        );
      else red.push(L("Schedule performance is {spi} (below {limit}).", vars));
    } else if (pct < i.amberPct)
      amber.push(
        L("Schedule performance is {spi} (below {limit}).", {
          spi: i.spi.toFixed(2),
          limit: (i.amberPct / 100).toFixed(2),
        })
      );
  }
  if ((i.eventAtRiskDays ?? 0) > 0) red.push(eventAtRiskText(i.eventAtRiskDays as number, L));
  if (i.contingencyShort) amber.push(contingencyShortText(i.contingencyShort, L));
  if (i.forecastFinish && i.requestedFinish && i.forecastFinish > i.requestedFinish)
    red.push(
      L("The forecast finish {forecast} is after the requested finish {requested}.", {
        forecast: i.forecastFinish,
        requested: i.requestedFinish,
      })
    );
  else if (i.forecastFinish && i.baselineFinish && i.forecastFinish > i.baselineFinish)
    amber.push(
      L("The forecast finish {forecast} is after the baseline finish {baseline}.", {
        forecast: i.forecastFinish,
        baseline: i.baselineFinish,
      })
    );
  if (red.length) return { rag: "RED", reasons: [...red, ...amber] };
  if (amber.length) return { rag: "AMBER", reasons: amber };
  return { rag: "GREEN", reasons: [] };
}

/** Thresholds are percentages; the red one must be lower than the amber one. */
export function ragThresholdsError(amberPct: number, redPct: number): string | null {
  if (![amberPct, redPct].every((n) => Number.isInteger(n) && n >= 1 && n <= 150))
    return "RAG thresholds must be whole percentages between 1 and 150.";
  if (redPct >= amberPct) return "The red threshold must be lower than the amber one.";
  return null;
}

const open = (a: TrackedActivity) => a.status !== "DONE";

/** Work that should be finished by now: planned to finish before today and not done. Oldest first. */
export function overdueActivities(
  activities: readonly TrackedActivity[],
  today: Day
): TrackedActivity[] {
  return activities
    .filter(
      (a) => isLeaf(a, activities) && open(a) && a.plannedFinish !== null && a.plannedFinish < today
    )
    .sort(
      (x, y) =>
        x.plannedFinish!.localeCompare(y.plannedFinish!) ||
        x.wbsCode.localeCompare(y.wbsCode, undefined, { numeric: true })
    );
}

/**
 * What the dashboard says when it has no risk to list. An empty register must never read as good news ("No open
 * risks"): it says the register is empty. Only a register whose risks are all closed says "no open risks".
 */
/**
 * The reasons of a status in a person's language: the stored ones are English, so another language builds them again
 * from the same figures (`ragInput`), exactly as the exports do.
 */
export function ragReasonsIn(
  m: { rag: Rag | null; ragReasons: string[]; ragInput?: RagInput | null },
  L: L
): string[] {
  return L.lang !== "en" && m.rag && m.ragInput ? ragStatus(m.ragInput, L).reasons : m.ragReasons;
}

export function noRisksText(totalRisks: number): string {
  return totalRisks === 0
    ? "Risk register is empty."
    : `No open risks: ${totalRisks === 1 ? "the only risk" : `all ${totalRisks} risks`} in the register ${totalRisks === 1 ? "is" : "are"} closed.`;
}

/** Length of the "due soon" window: today and the six days after it. */
export const DUE_WINDOW_DAYS = 7;
/** The heading and the empty text for that window. A rolling window, so it is never called "this week". */
export const DUE_WINDOW_LABEL = `Due in the next ${DUE_WINDOW_DAYS} days`;
export const DUE_WINDOW_EMPTY = `Nothing is due in the next ${DUE_WINDOW_DAYS} days.`;

/**
 * Work planned to finish from today through the next six days (seven calendar days). It is a rolling window, not
 * the organization's working week: a week-based list would be empty on the last working day, exactly when the
 * next days matter most, and would depend on which days each calendar treats as the weekend.
 */
export function dueThisWeek(activities: readonly TrackedActivity[], today: Day): TrackedActivity[] {
  const end = addCalendarDays(today, DUE_WINDOW_DAYS - 1);
  return activities
    .filter(
      (a) =>
        isLeaf(a, activities) &&
        open(a) &&
        a.plannedFinish !== null &&
        a.plannedFinish >= today &&
        a.plannedFinish <= end
    )
    .sort(
      (x, y) =>
        x.plannedFinish!.localeCompare(y.plannedFinish!) ||
        x.wbsCode.localeCompare(y.wbsCode, undefined, { numeric: true })
    );
}

/** Milestones and gates not yet done, soonest first. */
export function upcomingMilestones(
  activities: readonly TrackedActivity[],
  today: Day,
  limit = 6
): TrackedActivity[] {
  return activities
    .filter(
      (a) =>
        (a.isMilestone || a.isGate) &&
        open(a) &&
        a.plannedFinish !== null &&
        a.plannedFinish >= today
    )
    .sort(
      (x, y) =>
        x.plannedFinish!.localeCompare(y.plannedFinish!) ||
        x.wbsCode.localeCompare(y.wbsCode, undefined, { numeric: true })
    )
    .slice(0, limit);
}

export interface Rollup {
  overall: number;
  byWorkstream: Record<string, number>;
  byActivity: Record<string, number>;
}

/**
 * Percent complete rolled up from the leaves, weighted by baselined (else planned) working days. A
 * group made only of milestones counts each one equally. Everything is a whole percentage.
 */
export function rollupPercent(activities: readonly TrackedActivity[], cal: WorkCalendar): Rollup {
  const weightOf = (a: TrackedActivity) => {
    const w = baselineDuration(cal, a);
    if (w > 0) return w;
    if (a.isMilestone || a.isGate) return 0;
    if (a.plannedStart && a.plannedFinish)
      return Math.max(
        1,
        workingDaysBetween(cal, a.plannedStart, addCalendarDays(a.plannedFinish, 1))
      );
    return 1;
  };
  const leaves = activities.filter((a) => isLeaf(a, activities));
  const kids = new Map<string, string[]>();
  for (const a of activities)
    if (a.parentId) kids.set(a.parentId, [...(kids.get(a.parentId) ?? []), a.id]);
  const byId = new Map(activities.map((a) => [a.id, a]));
  const leavesUnder = (id: string): TrackedActivity[] => {
    const k = kids.get(id);
    return k ? k.flatMap(leavesUnder) : [byId.get(id)!];
  };
  const pct = (items: readonly TrackedActivity[]) => {
    if (items.length === 0) return 0;
    const total = items.reduce((s, a) => s + weightOf(a), 0);
    if (total === 0)
      return Math.round(items.reduce((s, a) => s + a.percentComplete, 0) / items.length);
    return Math.round(items.reduce((s, a) => s + weightOf(a) * a.percentComplete, 0) / total);
  };
  const byWorkstream: Record<string, number> = {};
  for (const ws of new Set(leaves.map((a) => a.workstreamId)))
    byWorkstream[ws] = pct(leaves.filter((a) => a.workstreamId === ws));
  const byActivity: Record<string, number> = {};
  for (const a of activities) if (kids.has(a.id)) byActivity[a.id] = pct(leavesUnder(a.id));
  return { overall: pct(leaves), byWorkstream, byActivity };
}

/** Working days the forecast finish is after (+) or before (-) the baseline finish. */
export function finishVarianceDays(
  cal: WorkCalendar,
  baselineFinish: Day,
  forecastFinish: Day
): number {
  return workingDaysBetween(cal, baselineFinish, forecastFinish);
}
