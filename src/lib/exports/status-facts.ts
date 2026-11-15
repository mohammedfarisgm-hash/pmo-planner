import type { ExportModel } from "@/lib/exports/model";
import type { Day } from "@/lib/scheduler";
import { stripControl } from "@/lib/exports/sanitize";
import { topOpenRisks } from "@/lib/risks/model";
import { ENGLISH, comma, countOf, type L } from "@/lib/exports/lang";

/**
 * The facts a status report is written from, and the no-AI wording of it. Pure.
 *
 * The AI never calculates and never decides what the report says is true: it receives these facts and may only
 * phrase them. What it writes is checked against them (`unsupportedNumbers`), and the "Decisions needed" slide
 * lists the facts themselves; a phrasing replaces a fact's own sentence only when it keeps the fact's reference
 * and every number in it (`applyDecisionPhrasing`).
 */

export interface StatusFacts {
  project: string;
  exportDate: Day;
  baselineVersion: number | null;
  status: string;
  rag: "GREEN" | "AMBER" | "RED" | null;
  ragReasons: string[];
  spi: number | null;
  overallPercent: number;
  requestedFinish: Day | null;
  baselineFinish: Day | null;
  forecastFinish: Day | null;
  /** Working days the forecast finish is after (+) or before (-) the baseline finish. */
  finishVarianceDays: number | null;
  overdueCount: number;
  workstreams: { name: string; percentComplete: number }[];
  upcomingMilestones: { code: string; name: string; date: Day | null }[];
  topRisks: { title: string; score: number; level: string; owner: string }[];
  /** How many risks the register holds: an empty register is stated as such, not as "no top risks". */
  riskRegister: { total: number; open: number };
  changeRequests: { approved: number; pending: number; rejected: number; withdrawn: number };
  /** Counts a report may mention, stated outright so a figure like "5 decisions" is a fact too. */
  counts: { decisions: number; workstreamsComplete: number; workstreams: number };
  /** The decisions to take, as facts. `id` is the position the AI refers to when it rephrases one. */
  decisions: { id: number; kind: string; ref: string; text: string }[];
}

export function statusFacts(m: ExportModel): StatusFacts {
  const count = (s: string) => m.changes.filter((c) => c.status === s).length;
  const open = m.risks.filter((r) => r.status.toLowerCase() !== "closed");
  return {
    project: stripControl(m.meta.projectName),
    exportDate: m.meta.exportDate,
    baselineVersion: m.meta.baselineVersion,
    status: m.meta.statusLabel,
    rag: m.meta.rag,
    ragReasons: m.meta.ragReasons,
    spi: m.meta.spi === null ? null : Number(m.meta.spi.toFixed(2)),
    overallPercent: m.meta.overallPercent,
    requestedFinish: m.meta.requestedFinish,
    baselineFinish: m.meta.baselineFinish,
    forecastFinish: m.meta.forecastFinish,
    finishVarianceDays: m.meta.finishVarianceDays,
    overdueCount: m.overdueCount,
    workstreams: m.workstreams.map((w) => ({ name: w.name, percentComplete: w.percentComplete })),
    upcomingMilestones: m.upcomingMilestones
      .slice(0, 5)
      .map((x) => ({ code: x.code, name: x.name, date: x.date })),
    riskRegister: { total: m.risks.length, open: open.length },
    topRisks: topOpenRisks(open, 5).map((r) => ({
      title: r.title,
      score: r.score,
      level: r.levelLabel,
      owner: r.ownerRole,
    })),
    changeRequests: {
      approved: count("APPROVED"),
      pending: count("PENDING"),
      rejected: count("REJECTED"),
      withdrawn: count("WITHDRAWN"),
    },
    counts: {
      decisions: m.decisions.length,
      workstreamsComplete: m.workstreams.filter((w) => w.percentComplete >= 100).length,
      workstreams: m.workstreams.length,
    },
    decisions: m.decisions.map((d, id) => ({ id, kind: d.kind, ref: d.ref, text: d.text })),
  };
}

export const RAG_WORD = { GREEN: "on track", AMBER: "at risk", RED: "off track" } as const;

function varianceText(v: number | null, L: L): string {
  if (v === null) return "";
  if (v === 0) return L("on the baseline finish");
  return L(
    v > 0 ? "{count} later than the baseline finish" : "{count} earlier than the baseline finish",
    { count: countOf(L, Math.abs(v), "working day") }
  );
}

/** What the deck says when no AI is configured, or when its answer is not usable: only the facts, in plain sentences. */
export interface DeckText {
  headline: string;
  summary: string;
  highlights: string[];
  nextSteps: string[];
}

export function templateStatusText(f: StatusFacts, L: L = ENGLISH): DeckText {
  const state = f.rag
    ? L(RAG_WORD[f.rag])
    : f.baselineVersion
      ? L("baselined")
      : L("still being planned");
  const headline = L("{project} is {state}", { project: f.project, state });
  const parts: string[] = [
    L("{project} is {n}% complete.", { project: f.project, n: f.overallPercent }),
  ];
  if (f.forecastFinish)
    parts.push(
      f.finishVarianceDays !== null
        ? L("The forecast finish is {date}, {variance}.", {
            date: f.forecastFinish,
            variance: varianceText(f.finishVarianceDays, L),
          })
        : L("The forecast finish is {date}.", { date: f.forecastFinish })
    );
  if (f.requestedFinish)
    parts.push(L("The requested finish is {date}.", { date: f.requestedFinish }));
  if (f.spi !== null)
    parts.push(L("The Schedule Performance Index is {spi}.", { spi: f.spi.toFixed(2) }));
  if (f.overdueCount > 0)
    parts.push(
      L(f.overdueCount === 1 ? "{count} is overdue." : "{count} are overdue.", {
        count: countOf(L, f.overdueCount, "activity", "activities"),
      })
    );
  const highlights: string[] = [];
  const done = f.workstreams.filter((w) => w.percentComplete >= 100);
  if (done.length)
    highlights.push(
      L("{count} complete: {names}.", {
        count: countOf(L, done.length, "workstream"),
        names: done.map((w) => w.name).join(comma(L)),
      })
    );
  const lead = [...f.workstreams].sort((a, b) => b.percentComplete - a.percentComplete)[0];
  if (lead && lead.percentComplete > 0 && lead.percentComplete < 100)
    highlights.push(
      L("{name} leads at {n}% complete.", { name: lead.name, n: lead.percentComplete })
    );
  if (f.changeRequests.approved > 0)
    highlights.push(
      L("{count} approved so far.", {
        count: countOf(L, f.changeRequests.approved, "change request"),
      })
    );
  for (const r of f.ragReasons.slice(0, 2)) highlights.push(r);
  if (highlights.length < 2)
    highlights.push(
      L("Baseline version {v} is the reference for this report.", {
        v: f.baselineVersion ?? L("none yet"),
      })
    );
  if (f.riskRegister.total === 0) highlights.push(L("The risk register is empty."));
  const nextSteps: string[] = [];
  for (const m of f.upcomingMilestones.slice(0, 3))
    nextSteps.push(
      !m.date
        ? L("Reach {code} {name}.", { code: m.code, name: m.name })
        : m.date < f.exportDate
          ? L("Reach {code} {name} (overdue since {date}).", {
              code: m.code,
              name: m.name,
              date: m.date,
            })
          : L("Reach {code} {name} by {date}.", { code: m.code, name: m.name, date: m.date })
    );
  if (f.decisions.length)
    nextSteps.push(
      L("Take the {count} listed on the previous slide.", {
        count: countOf(L, f.decisions.length, "decision"),
      })
    );
  if (f.overdueCount > 0)
    nextSteps.push(
      L("Clear the {count}.", {
        count: countOf(L, f.overdueCount, "overdue activity", "overdue activities"),
      })
    );
  while (nextSteps.length < 2)
    nextSteps.push(L("Keep progress updates current so the forecast stays reliable."));
  return {
    headline,
    summary: parts.join(" "),
    highlights: highlights.slice(0, 5),
    nextSteps: nextSteps.slice(0, 6),
  };
}

// ---------------------------------------------------------------------------------------------
// Checking what a model wrote
// ---------------------------------------------------------------------------------------------

const NUMBER = /\d+(?:[.,:-]\d+)*/g;

/** "0.90" and "0.9" are the same figure; a date or a count is compared as written. */
const normalize = (token: string) =>
  /^\d+(?:\.\d+)?$/.test(token) ? String(Number(token)) : token;

/**
 * Numbers (and dates) in `text` that are not figures in the facts: a model must not invent figures. Whole
 * figures are compared (a "6" is not found inside "2027-03-06").
 */
export function unsupportedNumbers(text: string, facts: StatusFacts): string[] {
  const known = new Set((JSON.stringify(facts).match(NUMBER) ?? []).map(normalize));
  return [...new Set(text.match(NUMBER) ?? [])].filter((n) => !known.has(normalize(n)));
}

export interface DecisionPhrasing {
  id: number;
  text: string;
}

export interface DeckDecision {
  kind: string;
  ref: string;
  /** What the slide shows: the model's wording when it kept every fact, else the fact's own sentence. */
  text: string;
  /** The fact's own sentence (also kept in the speaker notes). */
  fact: string;
  phrased: boolean;
}

/**
 * The decisions slide: ALWAYS the facts, in their order and no more. A phrasing is used for a fact only if its id
 * names that fact, it contains the fact's reference, and it contains every number the fact states.
 */
export function applyDecisionPhrasing(
  facts: StatusFacts,
  phrasings: readonly DecisionPhrasing[]
): DeckDecision[] {
  return facts.decisions.map((d) => {
    const p = phrasings.find((x) => x.id === d.id);
    const nums = d.text.match(NUMBER) ?? [];
    const ok =
      !!p &&
      p.text.toLowerCase().includes(d.ref.toLowerCase()) &&
      nums.every((n) => p.text.includes(n));
    return {
      kind: d.kind,
      ref: d.ref,
      text: ok ? stripControl(p!.text.trim()) : d.text,
      fact: d.text,
      phrased: ok,
    };
  });
}
