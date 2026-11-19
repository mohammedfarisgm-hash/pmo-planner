import { pertExpected } from "@/lib/plan/ops";
import { findCycle } from "@/lib/plan/graph";
import { WorkAxis, isWorkingDay, type Day, type WorkCalendar } from "./calendar";

/**
 * Critical Path Method over working days. Pure TypeScript, no AI, no I/O.
 *
 * MODEL
 *  - Time is a line of whole WORKING days numbered from 0 (see `WorkAxis`). A "boundary" `t`
 *    is the start of working day `t`. An activity occupies [start, finish) in boundaries, so
 *    it works on days start .. finish-1 and `finish = start + duration`. Because the line only
 *    contains working days, no activity can ever land on a weekend day, holiday or blackout.
 *  - Durations are rounded UP to whole working days (a 2.4-day PERT estimate takes 3 days).
 *    Milestones and gates take 0 days. A summary activity (one with children) has no duration
 *    of its own: it spans its leaf descendants.
 *  - A zero-duration activity (milestone or gate) is an event at a boundary. It is shown on the
 *    last working day BEFORE that boundary (the end of the work it follows), or on day 0 when it
 *    sits at the very start. Its successors then begin on the next working day.
 *  - FS, SS, FF and SF links with lag (positive) or lead (negative) are all honoured.
 *  - Links to or from a summary activity use its rolled-up start and finish. A summary that is a
 *    SUCCESSOR constrains every one of its leaves; a summary that is a PREDECESSOR of a start-based
 *    link (SS, SF) is driven by its earliest-starting leaf.
 *  - `startNoEarlierThan` holds an activity back until the first working day on or after that date
 *    (dragging a bar sets it). Links can still push it later; they are never overridden.
 *  - `bufferBefore[id]` adds that many working days of lead-in to every incoming link of an
 *    activity: contingency placed before a key milestone.
 *  - On the gate marked `holdsContingency` that lead-in is the project's whole contingency, held as
 *    one RESERVE in front of everything the event holds (the gate, and work done as late as possible
 *    before the event): it is added to the links that come into that block from outside, and to none
 *    inside it. See `SchedActivity.holdsContingency`.
 *
 * OUTPUT
 *  - Early dates (the ASAP schedule), late dates and total float (late start minus early start,
 *    in working days) from the backward pass, and the critical path (zero float).
 *    The backward pass is bounded by the project's own finish, so the critical path is the
 *    longest chain. `deadlineFloat` additionally measures slack against the requested finish.
 */

export type DurationBasis = "MOST_LIKELY" | "PERT";
export type LinkType = "FS" | "SS" | "FF" | "SF";

export interface SchedDependency {
  predecessorId: string;
  type: LinkType;
  /** Working days; negative is a lead. */
  lagDays: number;
}

export interface SchedActivity {
  id: string;
  parentId: string | null;
  name: string;
  wbsCode: string;
  workstreamId: string;
  durationO: number;
  durationM: number;
  durationP: number;
  isMilestone: boolean;
  isGate: boolean;
  /** PMBOK standard items: scope options never propose removing these. */
  protected?: boolean;
  /** Closing work (the CLOSING process group): it can only start once the delivery, and so the event, is over. */
  closing?: boolean;
  dependencies: SchedDependency[];
  /**
   * "Start no earlier than" constraint. Work begins on the first working day on or after it, and
   * never before its links allow. On a summary it applies to every leaf below it.
   */
  startNoEarlierThan?: Day | null;
  /**
   * Where the EVENT holds this activity: delivery work cannot start before the event does. It acts like
   * `startNoEarlierThan`, but it is not a plan decision: sizing the project's contingency ignores it
   * (`ScheduleOptions.ignoreEventPins`), so waiting for the event is never counted as work to buffer.
   */
  eventPin?: Day | null;
  /**
   * An execution day ("Execute Day N"): the activity happens ON this calendar day, even when it is a weekend day or a
   * holiday. It is the one exception to the working calendar. The engine still places it on the working-day line (the
   * first working day on or after it, so links and float stay consistent); only the dates it reports are this day.
   * Always set together with `eventPin`.
   */
  fixedDay?: Day | null;
  /** "Execute Day N": the 1-based day of the event this activity is. `applyEvent` turns it into the pin and fixed day. */
  eventDay?: number | null;
  /**
   * "As late as possible" before the event: set (by `applyEvent`) to Event Day 1 for an activity that must finish on the
   * working day before it. The activity then starts no earlier than that finish minus its own length, and links can only
   * push it later. Like `eventPin` it is the event's doing, not a plan decision: `ignoreEventPins` leaves it out.
   */
  finishBefore?: Day | null;
  /** The plan's own choice: this activity finishes just before Event Day 1 (`applyEvent` turns it into `finishBefore`). */
  finishBeforeEvent?: boolean;
  /** The plan's own choice: this activity is held to the last day of the event (`applyEvent` pins it like an execution day). */
  heldToLastEventDay?: boolean;
  /**
   * A level-of-effort activity (Change Control, Status Reporting): it starts when its links allow and runs until THIS
   * activity (the closure gate) is reached, so its length is whatever the project's length makes it. It never delays
   * the activity it spans to and is never critical. Ignored when the target depends on it (that would be a cycle).
   */
  spanTo?: string | null;
  /**
   * Facts, not plans: an activity that has already started ignores its incoming links (and any
   * contingency placed before it), so it stays where it really happened.
   */
  ignoreLinks?: boolean;
  /**
   * The gate the WHOLE contingency is held in front of: Go-Live Approval of a project with a fixed date that is planned
   * with that rule (`fitToWindow` then gives the contingency to this gate alone, instead of sharing it out over the
   * gates). Its lead-in (`bufferBefore`) is a RESERVE in front of everything the event holds: it lengthens every link
   * that comes into that block (this gate, and the work done as late as possible before the event) from outside it, and
   * no link inside the block. So the preparation has to be ready that many working days before the work that is done
   * just before the event, and that work and the gate stay where the event puts them. The reserve GIVES WAY to the
   * event: it never moves the event's own days or the work done just before it; when the preparation has used some of
   * it up, less is held (`ScheduleResult.reserve`), and float says how much is left. With no lead-in on the gate the
   * mark changes nothing (a baseline frozen under the older rule is scheduled exactly as it was).
   */
  holdsContingency?: boolean;
}

export interface ScheduleOptions {
  calendar: WorkCalendar;
  /** Project start; the schedule begins on the first working day on or after it. */
  startDay: Day;
  /** Requested finish, used only for `deadlineFloat` and `deadlineIndex`. */
  deadlineDay?: Day | null;
  basis?: DurationBasis;
  bufferBefore?: Readonly<Record<string, number>>;
  /** Leave out the event pins: the length of the work itself, as if the event did not hold anything back. */
  ignoreEventPins?: boolean;
}

export interface ScheduledActivity {
  id: string;
  isSummary: boolean;
  /** True for a zero-duration leaf (milestone or gate). */
  isEvent: boolean;
  /** Scheduled whole working days; for a summary, the length of its span. */
  duration: number;
  /** Working-day boundaries: the activity works on days startIndex .. finishIndex - 1. */
  startIndex: number;
  finishIndex: number;
  /** First and last working day of the work (the same day for an event). */
  start: Day;
  finish: Day;
  lateStartIndex: number;
  lateFinishIndex: number;
  lateStart: Day;
  lateFinish: Day;
  /** Working days the activity can slip without delaying the project's finish. */
  totalFloat: number;
  /** Float measured against the requested finish; negative means it cannot make the date. */
  deadlineFloat: number | null;
  isCritical: boolean;
  bufferBefore: number;
}

export interface ScheduleResult {
  activities: ScheduledActivity[];
  byId: Record<string, ScheduledActivity>;
  /** First working day of the schedule. */
  startDay: Day;
  /** Length of the schedule in working days. */
  finishIndex: number;
  /** Last working day of the schedule. */
  finishDay: Day;
  /** Working days in [start, requested finish], or null without a deadline. */
  deadlineIndex: number | null;
  /** Ids of the critical leaf activities in schedule order. */
  criticalPath: string[];
  /**
   * The reserve in front of what the event holds, when the plan has one (`SchedActivity.holdsContingency`): how much was
   * set aside and how much of it this schedule really holds. A reserve gives way to the event, so `held` is less than
   * `asked` when the preparation has used some of it up (and 0 when the preparation itself is late).
   */
  reserve?: { gateId: string; asked: number; held: number } | null;
}

export class ScheduleError extends Error {
  constructor(
    message: string,
    /** Ids along a dependency cycle (first repeated at the end), when the problem is a cycle. */
    public readonly cycle: string[] = []
  ) {
    super(message);
    this.name = "ScheduleError";
  }
}

/** Whole working days the activity takes: 0 for milestones and gates, else the rounded-up estimate. */
export function scheduledDuration(
  a: Pick<SchedActivity, "isMilestone" | "isGate" | "durationO" | "durationM" | "durationP">,
  basis: DurationBasis = "MOST_LIKELY"
): number {
  if (a.isMilestone || a.isGate) return 0;
  const raw = basis === "PERT" ? pertExpected(a.durationO, a.durationM, a.durationP) : a.durationM;
  if (!Number.isFinite(raw) || raw < 0) throw new ScheduleError(`Invalid duration ${raw}`);
  // The epsilon keeps 3.0000000000000004 (floating point) from becoming 4 days.
  // Math.max also turns the -0 that rounding a tiny negative number gives into a plain 0.
  return Math.max(0, Math.ceil(raw - 1e-9));
}

interface Edge {
  type: LinkType;
  lag: number;
  predLeaves: string[];
  succLeaves: string[];
  /** For SS and SF from a group: the earliest-starting predecessor leaf (set in the forward pass). */
  driver: string | null;
}

const nameOf = (byId: Map<string, SchedActivity>, id: string) => byId.get(id)?.name ?? id;

/** Schedules the activities. Throws `ScheduleError` on a cycle or inconsistent input. */
export function schedulePlan(
  activities: readonly SchedActivity[],
  opts: ScheduleOptions
): ScheduleResult {
  const basis = opts.basis ?? "MOST_LIKELY";
  const buffer = opts.bufferBefore ?? {};
  const axis = new WorkAxis(opts.calendar, opts.startDay);

  // ---- validate and index -------------------------------------------------------------
  const byId = new Map<string, SchedActivity>();
  const order = new Map<string, number>();
  activities.forEach((a, i) => {
    if (byId.has(a.id)) throw new ScheduleError(`Duplicate activity id ${a.id}`);
    byId.set(a.id, a);
    order.set(a.id, i);
  });
  for (const a of activities) {
    if (a.parentId !== null && !byId.has(a.parentId))
      throw new ScheduleError(`"${a.name}" has a parent that does not exist`);
    if (a.parentId === a.id) throw new ScheduleError(`"${a.name}" is its own parent`);
    for (const d of a.dependencies) {
      if (!byId.has(d.predecessorId))
        throw new ScheduleError(`"${a.name}" depends on an activity that does not exist`);
      if (d.predecessorId === a.id) throw new ScheduleError(`"${a.name}" depends on itself`);
      if (!Number.isInteger(d.lagDays))
        throw new ScheduleError(`"${a.name}" has a lag that is not a whole number`);
    }
  }
  const planCycle = findCycle([...activities]);
  if (planCycle)
    throw new ScheduleError(
      `Circular dependency: ${planCycle.map((id) => `"${nameOf(byId, id)}"`).join(" -> ")}`,
      planCycle
    );

  // ---- hierarchy: leaves and summaries --------------------------------------------------
  const children = new Map<string, string[]>();
  for (const a of activities)
    if (a.parentId) children.set(a.parentId, [...(children.get(a.parentId) ?? []), a.id]);
  const leafMemo = new Map<string, string[]>();
  const leavesOf = (id: string, depth = 0): string[] => {
    if (depth > activities.length)
      throw new ScheduleError("The activity hierarchy contains a loop");
    const memo = leafMemo.get(id);
    if (memo) return memo;
    const kids = children.get(id);
    const out = kids ? kids.flatMap((k) => leavesOf(k, depth + 1)) : [id];
    leafMemo.set(id, out);
    return out;
  };
  const leafIds = activities.filter((a) => !children.has(a.id)).map((a) => a.id);
  for (const a of activities) leavesOf(a.id);

  const dur = new Map<string, number>();
  const buf = new Map<string, number>();
  for (const id of leafIds) {
    const own = byId.get(id)!;
    let d = scheduledDuration(own, basis);
    // An execution day on a weekend day or a holiday takes no room on the working-day line: it happens on its own
    // day (reported below), and the work that follows the event is not pushed back a day for it.
    if (own.fixedDay && !isWorkingDay(opts.calendar, own.fixedDay)) d = 0;
    dur.set(id, d);
    const b = byId.get(id)!.ignoreLinks ? 0 : (buffer[id] ?? 0);
    if (!Number.isInteger(b) || b < 0)
      throw new ScheduleError("Buffer must be a whole number of working days, 0 or more");
    buf.set(id, b);
  }

  // ---- expand dependencies to leaf level and order the leaves ---------------------------
  const edges: Edge[] = [];
  const inEdges = new Map<string, Edge[]>(); // leaf -> edges that constrain it
  const outEdges = new Map<string, Edge[]>(); // leaf -> edges it constrains
  for (const id of leafIds) {
    inEdges.set(id, []);
    outEdges.set(id, []);
  }
  for (const x of activities)
    for (const d of x.dependencies) {
      const e: Edge = {
        type: d.type,
        lag: d.lagDays,
        predLeaves: leavesOf(d.predecessorId),
        succLeaves: leavesOf(x.id),
        driver: null,
      };
      edges.push(e);
      for (const s of e.succLeaves) if (!byId.get(s)!.ignoreLinks) inEdges.get(s)!.push(e);
      for (const p of e.predLeaves) outEdges.get(p)!.push(e);
    }
  const indegree = new Map<string, number>();
  for (const id of leafIds) {
    let n = 0;
    for (const e of inEdges.get(id)!) n += e.predLeaves.length;
    indegree.set(id, n);
  }
  const topo: string[] = [];
  const ready = leafIds
    .filter((id) => indegree.get(id) === 0)
    .sort((a, b) => order.get(a)! - order.get(b)!);
  while (ready.length) {
    const id = ready.shift()!;
    topo.push(id);
    for (const e of outEdges.get(id)!)
      for (const s of e.succLeaves) {
        if (byId.get(s)!.ignoreLinks) continue;
        const left = indegree.get(s)! - 1;
        indegree.set(s, left);
        if (left === 0) {
          ready.push(s);
          ready.sort((a, b) => order.get(a)! - order.get(b)!);
        }
      }
  }
  if (topo.length < leafIds.length) {
    const stuck = leafIds.filter((id) => !topo.includes(id));
    throw new ScheduleError(
      `These activities cannot be ordered because of a circular or self-referencing link through a group: ${stuck
        .slice(0, 6)
        .map((id) => `"${nameOf(byId, id)}"`)
        .join(", ")}`,
      stuck
    );
  }

  // ---- "start no earlier than" constraints, as working-day boundaries -----------------------
  const notBefore = new Map<string, number>();
  for (const a of activities) {
    const days = [a.startNoEarlierThan, opts.ignoreEventPins ? null : a.eventPin].filter(
      (d): d is Day => !!d
    );
    for (const d of days) {
      const at = axis.indexOnOrAfter(d);
      for (const leaf of leavesOf(a.id))
        notBefore.set(leaf, Math.max(notBefore.get(leaf) ?? 0, at));
    }
  }

  // As late as possible before the event: not before the working day that lets the activity finish just before it.
  if (!opts.ignoreEventPins)
    for (const id of leafIds) {
      const day = byId.get(id)!.finishBefore;
      if (!day) continue;
      const at = axis.indexOnOrAfter(day) - dur.get(id)!;
      if (at > (notBefore.get(id) ?? 0)) notBefore.set(id, at);
    }

  // ---- the reserve in front of what the event holds (see SchedActivity.holdsContingency) ---------
  const reserveGate =
    leafIds.find((id) => byId.get(id)!.holdsContingency && buf.get(id)! > 0) ?? null;
  /** The reserve that was set aside (the gate's lead-in). How much of it is HELD is worked out below. */
  const reserveAsked = reserveGate ? buf.get(reserveGate)! : 0;
  let reserve = reserveAsked;
  /** In the block the event holds: the gate the reserve is recorded on, and work done as late as possible before the event. */
  const heldByEvent = (id: string) =>
    id === reserveGate || (!opts.ignoreEventPins && !!byId.get(id)!.finishBefore);
  /**
   * The lead-in on the link from `pred` into `succ`. Ordinarily the successor's own lead-in, whatever the predecessor.
   * With a reserve: a link into the block from outside carries the reserve, a link inside the block carries nothing.
   */
  const leadIn = (succ: string, pred: string) =>
    reserveGate !== null && heldByEvent(succ) ? (heldByEvent(pred) ? 0 : reserve) : buf.get(succ)!;

  // ---- forward pass ----------------------------------------------------------------------
  const forward = () => {
    const ES = new Map<string, number>();
    const EF = new Map<string, number>();
    // A group that is a predecessor of a start-based link is driven by its earliest leaf: chosen again in every pass.
    for (const e of edges) e.driver = null;
    for (const id of topo) {
      const d = dur.get(id)!;
      let es = Math.max(id === reserveGate ? reserve : buf.get(id)!, notBefore.get(id) ?? 0);
      for (const e of inEdges.get(id)!) {
        let v: number;
        if (e.type === "FS" || e.type === "FF") {
          v = Math.max(...e.predLeaves.map((p) => EF.get(p)! + leadIn(id, p)));
        } else {
          if (e.driver === null)
            e.driver = e.predLeaves.reduce(
              (best, p) => (ES.get(p)! < ES.get(best)! ? p : best),
              e.predLeaves[0]
            );
          v = ES.get(e.driver)! + leadIn(id, e.driver);
        }
        const need = e.type === "FS" || e.type === "SS" ? v + e.lag : v + e.lag - d;
        if (need > es) es = need;
      }
      ES.set(id, es);
      EF.set(id, es + d);
    }
    return { ES, EF };
  };
  let pass = forward();
  if (reserveGate !== null) {
    // A reserve GIVES WAY to the event: it never moves anything the event holds (the days of the event, the work done
    // just before it). Where the preparation has used some of it up, that much less is held, and the rest is what the
    // feasibility figures call "short". Each day of reserve too many moves what the event holds by exactly one day, so the
    // furthest anything was moved is how much has to go.
    const all = pass;
    reserve = 0;
    const none = forward();
    let moved = 0;
    if (!opts.ignoreEventPins)
      for (const id of leafIds) {
        const a = byId.get(id)!;
        if (a.eventPin || a.fixedDay || a.finishBefore)
          moved = Math.max(moved, all.ES.get(id)! - none.ES.get(id)!);
      }
    reserve = Math.max(0, reserveAsked - moved);
    // The pass that counts is run last: it also leaves each link's driving leaf as this schedule has it (the backward
    // pass reads it).
    pass = forward();
  }
  const { ES, EF } = pass;
  // ---- level-of-effort activities run until the activity they span to ---------------------------
  const hammock = new Set<string>();
  for (const id of leafIds) {
    const target = byId.get(id)!.spanTo;
    if (!target || !ES.has(target) || target === id) continue;
    // Spanning to something that waits for this very activity would be a loop: leave it as an ordinary activity.
    const seen = new Set<string>([id]);
    const queue = [id];
    while (queue.length) {
      const x = queue.pop()!;
      for (const e of outEdges.get(x)!)
        for (const y of e.succLeaves)
          if (!seen.has(y)) {
            seen.add(y);
            queue.push(y);
          }
    }
    if (seen.has(target)) continue;
    const start = ES.get(id)!;
    const end = Math.max(ES.get(target)!, start + 1);
    EF.set(id, end);
    dur.set(id, end - start);
    hammock.add(id);
  }
  const finishIndex = leafIds.length ? Math.max(...leafIds.map((id) => EF.get(id)!)) : 0;

  // ---- backward pass ----------------------------------------------------------------------
  const LS = new Map<string, number>();
  const LF = new Map<string, number>();
  for (const id of [...topo].reverse()) {
    const d = dur.get(id)!;
    let lf = finishIndex;
    for (const e of outEdges.get(id)!)
      for (const x of e.succLeaves) {
        if (byId.get(x)!.ignoreLinks) continue;
        // A level-of-effort activity runs on to the end of the project: it never holds back what it follows.
        if (hammock.has(x)) continue;
        const b = leadIn(x, id);
        const succStart = LS.get(x)! - e.lag - b;
        const succFinish = LF.get(x)! - e.lag - b;
        if (e.type === "FS") lf = Math.min(lf, succStart);
        else if (e.type === "FF") lf = Math.min(lf, succFinish);
        else if (e.driver === null || e.driver === id) {
          // SS / SF constrain the predecessor's START (only its driving leaf, for a group).
          lf = Math.min(lf, (e.type === "SS" ? succStart : succFinish) + d);
        }
      }
    // An execution day is held to its own day: that day is a deadline for it and for everything it waits for, not only a
    // earliest start. When what comes before cannot be done in time, the float of all of it is negative.
    let ls = lf - d;
    const held = byId.get(id)!.fixedDay;
    if (held && !opts.ignoreEventPins) ls = Math.min(ls, axis.indexOnOrAfter(held));
    LF.set(id, ls + d);
    LS.set(id, ls);
  }

  // ---- dates --------------------------------------------------------------------------------
  const deadlineIndex = opts.deadlineDay ? axis.countThrough(opts.deadlineDay) : null;
  const eventDay = (t: number) => axis.dayAt(Math.max(0, t === 0 ? 0 : t - 1));
  const span = (s: number, f: number): { start: Day; finish: Day } =>
    f > s
      ? { start: axis.dayAt(Math.max(0, s)), finish: axis.dayAt(Math.max(0, f - 1)) }
      : { start: eventDay(s), finish: eventDay(s) };

  const leafResult = new Map<string, ScheduledActivity>();
  for (const id of leafIds) {
    const s = ES.get(id)!;
    const f = EF.get(id)!;
    const ls = LS.get(id)!;
    const lf = LF.get(id)!;
    const totalFloat = ls - s;
    let early = span(s, f);
    let late = span(ls, lf);
    const fixed = byId.get(id)!.fixedDay;
    if (fixed) {
      // An execution day is on its own calendar day. A longer one starts there and ends where the line puts it.
      const end = f - s <= 1 || early.finish < fixed ? fixed : early.finish;
      early = { start: fixed, finish: end };
      late = { start: fixed, finish: end };
    }
    leafResult.set(id, {
      id,
      isSummary: false,
      isEvent: f === s && !fixed,
      duration: dur.get(id)!,
      startIndex: s,
      finishIndex: f,
      start: early.start,
      finish: early.finish,
      lateStartIndex: ls,
      lateFinishIndex: lf,
      lateStart: late.start,
      lateFinish: late.finish,
      totalFloat,
      deadlineFloat: deadlineIndex === null ? null : totalFloat + (deadlineIndex - finishIndex),
      isCritical: totalFloat <= 0 && !hammock.has(id),
      // For the gate that holds the reserve: the part of it that is really held in this schedule.
      bufferBefore: id === reserveGate ? reserve : buf.get(id)!,
    });
  }
  const result = new Map<string, ScheduledActivity>();
  for (const a of activities) {
    const own = leafResult.get(a.id);
    if (own) {
      result.set(a.id, own);
      continue;
    }
    const ls = leavesOf(a.id).map((l) => leafResult.get(l)!);
    const s = Math.min(...ls.map((l) => l.startIndex));
    const f = Math.max(...ls.map((l) => l.finishIndex));
    const lateS = Math.min(...ls.map((l) => l.lateStartIndex));
    const lateF = Math.max(...ls.map((l) => l.lateFinishIndex));
    const totalFloat = Math.min(...ls.map((l) => l.totalFloat));
    let early = span(s, f);
    let late = span(lateS, lateF);
    if (ls.some((l) => byId.get(l.id)!.fixedDay)) {
      // An execution day is dated on its own calendar day, which the working-day line cannot express.
      early = {
        start: ls.map((l) => l.start).sort()[0],
        finish: ls
          .map((l) => l.finish)
          .sort()
          .at(-1)!,
      };
      late = {
        start: ls.map((l) => l.lateStart).sort()[0],
        finish: ls
          .map((l) => l.lateFinish)
          .sort()
          .at(-1)!,
      };
    }
    result.set(a.id, {
      id: a.id,
      isSummary: true,
      isEvent: false,
      duration: f - s,
      startIndex: s,
      finishIndex: f,
      start: early.start,
      finish: early.finish,
      lateStartIndex: lateS,
      lateFinishIndex: lateF,
      lateStart: late.start,
      lateFinish: late.finish,
      totalFloat,
      deadlineFloat: deadlineIndex === null ? null : totalFloat + (deadlineIndex - finishIndex),
      isCritical: ls.some((l) => l.isCritical),
      bufferBefore: 0,
    });
  }

  const ordered = activities.map((a) => result.get(a.id)!);
  const criticalPath = leafIds
    .filter((id) => leafResult.get(id)!.isCritical)
    .sort(
      (a, b) =>
        leafResult.get(a)!.startIndex - leafResult.get(b)!.startIndex ||
        order.get(a)! - order.get(b)!
    );
  const byIdOut: Record<string, ScheduledActivity> = {};
  for (const r of ordered) byIdOut[r.id] = r;
  return {
    activities: ordered,
    byId: byIdOut,
    startDay: axis.first,
    finishIndex,
    finishDay: axis.dayAt(Math.max(0, finishIndex - 1)),
    deadlineIndex,
    criticalPath,
    reserve:
      reserveGate === null ? null : { gateId: reserveGate, asked: reserveAsked, held: reserve },
  };
}
