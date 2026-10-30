/**
 * Recognises AI-written activities that ARE a PMBOK standard item under a
 * different wording ("Draft Project Charter" is the Project Charter), so the
 * plan does not get a second copy added by `ensureStandardItems`.
 *
 * Found by the first real-provider trial: models follow the prompt's advice to
 * use verb-led names, and every standard artifact came back duplicated because
 * only an exact name match was accepted.
 *
 * Deliberately conservative. A name matches only when, after normalisation
 * (case, punctuation, "&" -> "and", leading action verbs and fillers removed),
 * it EQUALS a listed alias. No substring or fuzzy matching: "Weekly risk
 * register review" must not be mistaken for the Risk Register. Gates and
 * artifacts never match each other ("Formal Closure and Sign-off" is the
 * closure artifact, not the Closure Sign-off gate).
 */

/** Leading words that describe the action, not the artifact. */
const LEADING_WORDS = new Set([
  "a",
  "an",
  "the",
  "our",
  "draft",
  "develop",
  "create",
  "prepare",
  "compile",
  "establish",
  "define",
  "produce",
  "finalise",
  "finalize",
  "write",
  "build",
  "set",
  "up",
  "setup",
  "conduct",
  "run",
  "hold",
  "obtain",
  "perform",
  "complete",
  "capture",
  "document",
  "maintain",
  "manage",
  "formalise",
  "formalize",
  "initiate",
  "identify",
  "agree",
  "publish",
  "issue",
  "weekly",
  "monthly",
  "ongoing",
  "regular",
  "initial",
]);

export function normalizeActivityName(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  while (words.length > 1 && LEADING_WORDS.has(words[0])) words.shift();
  return words.join(" ");
}

/** Accepted normalised names per standard key (normalisation applied to these too). */
const ALIASES: Record<string, string[]> = {
  PROJECT_CHARTER: ["project charter", "charter", "project charter document"],
  STAKEHOLDER_REGISTER: [
    "stakeholder register",
    "stakeholders register",
    "stakeholder identification",
    "stakeholders",
    "stakeholder identification and register",
  ],
  SCOPE_STATEMENT: [
    "scope statement",
    "project scope statement",
    "project scope",
    "scope",
    "scope definition",
  ],
  WBS: ["work breakdown structure", "wbs", "work breakdown structure wbs", "project wbs"],
  BASELINES: [
    "schedule and budget baseline",
    "schedule and budget baselines",
    "budget and schedule baseline",
    "schedule budget baseline",
    "project baseline",
    "project baselines",
    "baseline",
    "baselines",
    "schedule baseline and budget baseline",
  ],
  RISK_REGISTER: ["risk register", "project risk register"],
  COMM_PLAN: [
    "communication plan",
    "communications plan",
    "project communication plan",
    "project communications plan",
    "communication management plan",
  ],
  CHANGE_CONTROL: [
    "change control",
    "change control log",
    "change control process",
    "change control procedure",
    "change management process",
    "change control process and log",
  ],
  STATUS_REPORTING: [
    "status reporting",
    "status report",
    "status reports",
    "project status reporting",
    "project status reports",
    "progress reporting",
  ],
  LESSONS_LEARNED: [
    "lessons learned",
    "lessons learned review",
    "lessons learned session",
    "lessons learned report",
    "lessons learned register",
    "lessons learned workshop",
    "project lessons learned",
  ],
  FORMAL_CLOSURE: [
    "formal closure",
    "formal closure and handover",
    "formal closure and sign off",
    "formal closure sign off",
    "formal closure signoff",
    "formal closure sign off and handover",
    "formal project closure",
    "project closure",
    "project closure and handover",
    "closure and handover",
    "handover and closure",
  ],
  GATE_CHARTER: [
    "charter sign off",
    "charter signoff",
    "charter approval",
    "project charter sign off",
  ],
  GATE_PLAN: ["plan approval", "project plan approval", "planning approval", "plan sign off"],
  GATE_GOLIVE: ["go live approval", "golive approval", "go live sign off", "go live decision"],
  GATE_CLOSURE: [
    "closure sign off",
    "project closure sign off",
    "closure approval",
    "final sign off",
    // The prompt names the closing ARTIFACT "Formal Closure/Sign-off"; a model that flags that very item as a gate has
    // written the closure gate. Found in a real plan, where it left three closing items next to each other.
    "formal closure sign off",
    "formal closure and sign off",
    "formal closure signoff",
    "project closure and sign off",
    "formal project closure sign off",
  ],
};

const NORMALIZED_ALIASES: Map<string, Set<string>> = new Map(
  Object.entries(ALIASES).map(([key, list]) => [key, new Set(list.map(normalizeActivityName))])
);

/**
 * Does this activity read as the standard item `key`?
 * `isGate` must agree with the item: artifacts never adopt gates and gates never adopt artifacts.
 */
export function matchesStandardItem(
  key: string,
  itemIsGate: boolean,
  activity: { name: string; isGate: boolean }
): boolean {
  if (activity.isGate !== itemIsGate) return false;
  return NORMALIZED_ALIASES.get(key)?.has(normalizeActivityName(activity.name)) ?? false;
}
