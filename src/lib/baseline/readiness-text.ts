import { contingencyShortText, eventAtRiskText } from "@/lib/progress/feasibility-text";
import { countOf, type L } from "@/lib/exports/lang";

/**
 * What the baseline readiness check says, in a language other than English. The check itself (`readiness.ts`) writes its
 * sentences in English, in many shapes, with names and figures from several modules. English readers get those sentences as
 * they are. Another language gets the same figure where the shape is known, and otherwise a sentence that names the KIND of
 * problem; the details are on the screen it points to. Pure and small on purpose: the screens and the exports both use it.
 */
export const BLOCKER_SENTENCES: Record<string, string> = {
  PLAN_INVALID: "The plan has errors that must be fixed.",
  RACI: "The RACI matrix has gaps: every activity needs one accountable person and at least one responsible person.",
  GATE_APPROVER: "An approval gate has no approver chosen.",
  NO_SCHEDULE: "There is no schedule yet.",
  SCHEDULE_CONFLICT: "The schedule has a conflict that must be resolved.",
  MISSED_FINISH: "The plan misses its finish date.",
  PENDING_REPLAN:
    "Activities have moved since the plan was last accepted: review and confirm the re-plan.",
  NO_EVENT_DATES: "The event dates are not set.",
};

/**
 * A blocker's sentence in the reader's language. English is the readiness check's own sentence. For the kinds whose sentence
 * carries a figure or a name the shape is read back (so the figure is the same in Arabic); any other sentence is replaced by
 * the one for its kind.
 */
export function blockerText(b: { kind: string; message: string }, L: L): string {
  if (L.lang === "en") return b.message;
  const m = b.message;
  let hit: RegExpMatchArray | null;
  if (b.kind === "PENDING_REPLAN" && (hit = m.match(/^(\d+) activit(?:y has|ies have) moved/)))
    return L("{count} moved since the plan was last accepted: review and confirm the re-plan.", {
      count: countOf(L, Number(hit[1]), "activity", "activities"),
    });
  if (b.kind === "PLAN_INVALID" && (hit = m.match(/^The plan has (\d+) errors?/)))
    return L("The plan has {count} that must be fixed.", {
      count: countOf(L, Number(hit[1]), "error"),
    });
  if (b.kind === "GATE_APPROVER" && (hit = m.match(/^(.+): choose who approves this gate\.$/)))
    return L("{label}: choose who approves this gate.", { label: hit[1] });
  if (b.kind === "MISSED_FINISH") {
    if (
      (hit = m.match(
        /^Event at risk: preparation finishes (\d+) working days? after Event Day 1\.$/
      ))
    )
      return eventAtRiskText(Number(hit[1]), L);
    if (
      (hit = m.match(
        /^The plan finishes on (\S+), (\d+) working days? after the requested finish of (\S+)\.$/
      ))
    )
      return L("The plan finishes on {finish}, {late} after the requested finish of {requested}.", {
        finish: hit[1],
        late: countOf(L, Number(hit[2]), "working day"),
        requested: hit[3],
      });
  }
  return L(BLOCKER_SENTENCES[b.kind] ?? "The plan cannot be baselined yet.");
}

/**
 * A warning's sentence in the reader's language (warnings never stop a baseline). The four about what is missing are fixed
 * sentences; the one about the contingency carries three figures, which are read back and written again.
 */
export function warningText(w: { kind: string; message: string }, L: L): string {
  if (L.lang === "en") return w.message;
  switch (w.kind) {
    case "NO_RISKS":
      return L("The risk register is empty. A baseline freezes it as it is.");
    case "NO_COMMS":
      return L("The communication plan is empty: nobody is told anything on a schedule.");
    case "NO_BUDGET":
      return L("The charter has no budget.");
    case "NO_DELIVERABLES":
      return L("The charter lists no deliverables.");
    case "CONTINGENCY_SHORT": {
      const hit = w.message.match(
        /^Ready in time with (\d+) working days? to spare, but the contingency needs (\d+)\. Short by (\d+)\.$/
      );
      if (hit)
        return contingencyShortText(
          { spareDays: Number(hit[1]), neededDays: Number(hit[2]), shortDays: Number(hit[3]) },
          L
        );
    }
  }
  return w.message;
}
