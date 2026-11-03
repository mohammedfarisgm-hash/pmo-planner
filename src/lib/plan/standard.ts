import { findCycle } from "./graph";
import { newId, renumber } from "./ops";
import { matchesStandardItem } from "./standard-match";
import type { Plan, PlanActivity, ProcessGroup } from "./types";

/**
 * The PMBOK standard artifacts and phase gates every plan must contain,
 * regardless of whether it came from the AI or a built-in template.
 * `ensureStandardItems` is the enforcement point: whatever the model returns,
 * missing items are added and wired into the gate chain.
 */

export interface StandardItem {
  key: string;
  name: string;
  description: string;
  deliverable: string;
  processGroup: ProcessGroup;
  ownerRole: string;
  durations: [number, number, number]; // O, M, P in working days
  isMilestone?: boolean;
  isGate?: boolean;
}

export const GATE_KEYS = {
  charter: "GATE_CHARTER",
  plan: "GATE_PLAN",
  golive: "GATE_GOLIVE",
  closure: "GATE_CLOSURE",
} as const;

export const STANDARD_ITEMS: StandardItem[] = [
  {
    key: "PROJECT_CHARTER",
    name: "Project Charter",
    description:
      "Authorise the project: objectives, high-level scope, success criteria, sponsor and PM authority.",
    deliverable: "Approved project charter",
    processGroup: "INITIATING",
    ownerRole: "Project Manager",
    durations: [2, 3, 5],
  },
  {
    key: "STAKEHOLDER_REGISTER",
    name: "Stakeholder Register",
    description: "Identify stakeholders and assess their power, interest and expectations.",
    deliverable: "Stakeholder register",
    processGroup: "INITIATING",
    ownerRole: "Project Manager",
    durations: [1, 2, 3],
  },
  {
    key: GATE_KEYS.charter,
    name: "Charter Sign-off",
    description: "Sponsor approves the charter and releases the project to planning.",
    deliverable: "Signed charter approval",
    processGroup: "INITIATING",
    ownerRole: "Project Sponsor",
    durations: [0, 0, 0],
    isMilestone: true,
    isGate: true,
  },
  {
    key: "SCOPE_STATEMENT",
    name: "Scope Statement",
    description: "Document in-scope and out-of-scope work, deliverables and acceptance criteria.",
    deliverable: "Scope statement",
    processGroup: "PLANNING",
    ownerRole: "Project Manager",
    durations: [2, 3, 5],
  },
  {
    key: "WBS",
    name: "Work Breakdown Structure",
    description:
      "Decompose the scope into workstreams and activities with estimates and dependencies.",
    deliverable: "Approved WBS and activity list",
    processGroup: "PLANNING",
    ownerRole: "Project Manager",
    durations: [2, 3, 5],
  },
  {
    key: "BASELINES",
    name: "Schedule & Budget Baseline",
    description: "Agree the schedule and budget baselines that progress will be measured against.",
    deliverable: "Schedule and budget baselines",
    processGroup: "PLANNING",
    ownerRole: "Project Manager",
    durations: [1, 2, 4],
  },
  {
    key: "RISK_REGISTER",
    name: "Risk Register",
    description: "Identify and assess risks, agree responses and owners.",
    deliverable: "Risk register",
    processGroup: "PLANNING",
    ownerRole: "Project Manager",
    durations: [2, 3, 4],
  },
  {
    key: "COMM_PLAN",
    name: "Communication Plan",
    description: "Define who needs what information, how often and through which channel.",
    deliverable: "Communication plan",
    processGroup: "PLANNING",
    ownerRole: "Project Manager",
    durations: [1, 2, 3],
  },
  {
    key: GATE_KEYS.plan,
    name: "Plan Approval",
    description: "Steering committee approves the project plan and baselines.",
    deliverable: "Signed plan approval",
    processGroup: "PLANNING",
    ownerRole: "Steering Committee",
    durations: [0, 0, 0],
    isMilestone: true,
    isGate: true,
  },
  {
    key: "CHANGE_CONTROL",
    name: "Change Control",
    description: "Operate the change request process: log, assess, decide and communicate changes.",
    deliverable: "Change log and decisions",
    processGroup: "MONITORING_CONTROLLING",
    ownerRole: "Project Manager",
    durations: [1, 2, 3],
  },
  {
    key: "STATUS_REPORTING",
    name: "Status Reporting",
    description:
      "Report progress, forecast, risks and decisions needed to stakeholders on the agreed cadence.",
    deliverable: "Regular status reports",
    processGroup: "MONITORING_CONTROLLING",
    ownerRole: "Project Manager",
    durations: [1, 2, 3],
  },
  {
    key: GATE_KEYS.golive,
    name: "Go-Live Approval",
    description: "Sponsor confirms readiness and approves delivery / go-live.",
    deliverable: "Signed go-live approval",
    processGroup: "MONITORING_CONTROLLING",
    ownerRole: "Project Sponsor",
    durations: [0, 0, 0],
    isMilestone: true,
    isGate: true,
  },
  {
    key: "LESSONS_LEARNED",
    name: "Lessons Learned",
    description: "Capture what worked, what did not and recommendations for future projects.",
    deliverable: "Lessons learned register",
    processGroup: "CLOSING",
    ownerRole: "Project Manager",
    durations: [1, 2, 3],
  },
  {
    key: "FORMAL_CLOSURE",
    name: "Formal Closure & Handover",
    description:
      "Confirm deliverables are accepted, contracts closed, resources released and ownership handed over.",
    deliverable: "Closure report and acceptance",
    processGroup: "CLOSING",
    ownerRole: "Project Manager",
    durations: [1, 2, 3],
  },
  {
    key: GATE_KEYS.closure,
    name: "Closure Sign-off",
    description: "Sponsor formally closes the project.",
    deliverable: "Signed closure approval",
    processGroup: "CLOSING",
    ownerRole: "Project Sponsor",
    durations: [0, 0, 0],
    isMilestone: true,
    isGate: true,
  },
];

export const STANDARD_KEYS = STANDARD_ITEMS.map((s) => s.key);

/** Control activities that run for the whole delivery: from their start until the closure gate (level of effort). */
export const RUN_UNTIL_CLOSURE_KEYS: readonly string[] = ["CHANGE_CONTROL", "STATUS_REPORTING"];
/** Change Control and Status Reporting: level-of-effort work. It spans from Plan Approval to Closure Sign-off and is never critical. */
export const isLevelOfEffort = (a: { standardKey?: string | null } | undefined | null): boolean =>
  !!a?.standardKey && RUN_UNTIL_CLOSURE_KEYS.includes(a.standardKey);
export const MANAGEMENT_WORKSTREAM_NAME = "Project Management";

/**
 * The workstream that already holds most of the plan's standard items (a model's own "Project Governance & Management"),
 * so what is still missing goes next to them instead of into a second, separate management workstream.
 */
function workstreamHoldingMostStandardItems(plan: Plan) {
  const count = new Map<string, number>();
  for (const a of plan.activities)
    if (a.standardKey) count.set(a.workstreamId, (count.get(a.workstreamId) ?? 0) + 1);
  const best = [...count.entries()].sort((x, y) => y[1] - x[1])[0];
  return best ? plan.workstreams.find((w) => w.id === best[0]) : undefined;
}

function toActivity(item: StandardItem, workstreamId: string): PlanActivity {
  return {
    id: newId(),
    workstreamId,
    parentId: null,
    wbsCode: "",
    name: item.name,
    description: item.description,
    deliverable: item.deliverable,
    processGroup: item.processGroup,
    durationO: item.durations[0],
    durationM: item.durations[1],
    durationP: item.durations[2],
    effortHours: null,
    ownerRole: item.ownerRole,
    isMilestone: !!item.isMilestone,
    isGate: !!item.isGate,
    standardKey: item.key,
    dependencies: [],
  };
}

const find = (plan: Plan, key: string) => plan.activities.find((a) => a.standardKey === key);

/**
 * Guarantees the plan contains every standard artifact and the four phase
 * gates, wired in a sensible chain:
 *   Charter Sign-off  <- Charter, Stakeholder Register
 *   Plan Approval     <- Charter Sign-off + all planning artifacts + (every Planning-phase task)
 *   Go-Live Approval  <- every Executing-phase leaf activity
 *   Lessons Learned, Formal Closure <- Go-Live and every delivery activity after it
 *   Closure Sign-off  <- Go-Live, Lessons Learned, Formal Closure
 * Items already present (matched by `standardKey`, or for AI output that
 * omitted the key by exact name or a known alias, see standard-match.ts) are kept,
 * not duplicated. Existing dependencies
 * are never removed; links that would create a cycle are skipped.
 */
export function ensureStandardItems(input: Plan): Plan {
  let plan: Plan = {
    workstreams: [...input.workstreams],
    activities: input.activities.map((a) => ({ ...a })),
  };

  // 1) Adopt unlabelled activities that ARE a standard item: exact name first, then the same item
  //    under another wording ("Draft Project Charter"), so models' verb-led names do not duplicate it.
  for (const item of STANDARD_ITEMS) {
    if (find(plan, item.key)) continue;
    const free = plan.activities.filter((a) => !a.standardKey);
    const match =
      free.find((a) => a.name.trim().toLowerCase() === item.name.toLowerCase()) ??
      free.find((a) => matchesStandardItem(item.key, !!item.isGate, a));
    if (match) match.standardKey = item.key;
  }

  // 2) Find or create the management workstream, then add what's still missing.
  let mgmt =
    plan.workstreams.find(
      (w) => w.name.trim().toLowerCase() === MANAGEMENT_WORKSTREAM_NAME.toLowerCase()
    ) ?? workstreamHoldingMostStandardItems(plan);
  const missing = STANDARD_ITEMS.filter((s) => !find(plan, s.key));
  if (missing.length && !mgmt) {
    mgmt = {
      id: newId("new-ws"),
      name: MANAGEMENT_WORKSTREAM_NAME,
      description: "PMBOK standard artifacts, approval gates and project controls.",
    };
    plan = { ...plan, workstreams: [mgmt, ...plan.workstreams] };
  }
  for (const item of missing) plan.activities.push(toActivity(item, mgmt!.id));

  plan = renumber(plan);
  const get = (key: string) => find(plan, key)!;

  // 3) Wire gates (never remove existing links; skip any link that would form a cycle).
  const link = (succKey: string, predIds: string[]) => {
    const succ = get(succKey);
    for (const pid of predIds) {
      if (pid === succ.id || succ.dependencies.some((d) => d.predecessorId === pid)) continue;
      const trial = plan.activities.map((a) =>
        a.id === succ.id
          ? {
              ...a,
              dependencies: [
                ...a.dependencies,
                { predecessorId: pid, type: "FS" as const, lagDays: 0 },
              ],
            }
          : a
      );
      if (hasCycleAfter(trial)) continue;
      succ.dependencies = [...succ.dependencies, { predecessorId: pid, type: "FS", lagDays: 0 }];
    }
  };
  const idOf = (key: string) => get(key).id;
  const leafIds = (g: ProcessGroup, exclude: Set<string>) =>
    plan.activities
      .filter(
        (a) =>
          a.processGroup === g &&
          !a.isGate &&
          !exclude.has(a.id) &&
          !plan.activities.some((c) => c.parentId === a.id)
      )
      .map((a) => a.id);
  const std = new Set(plan.activities.filter((a) => a.standardKey).map((a) => a.id));

  link(GATE_KEYS.charter, ["PROJECT_CHARTER", "STAKEHOLDER_REGISTER"].map(idOf));
  const initiating = leafIds("INITIATING", new Set());
  link(GATE_KEYS.charter, initiating);
  link("SCOPE_STATEMENT", [idOf(GATE_KEYS.charter)]);
  link("WBS", [idOf("SCOPE_STATEMENT")]);
  link("BASELINES", [idOf("WBS")]);
  link("RISK_REGISTER", [idOf("WBS")]);
  link("COMM_PLAN", [idOf("STAKEHOLDER_REGISTER")]);
  link(
    GATE_KEYS.plan,
    ["SCOPE_STATEMENT", "WBS", "BASELINES", "RISK_REGISTER", "COMM_PLAN"].map(idOf)
  );
  link(GATE_KEYS.plan, leafIds("PLANNING", std));
  const executing = leafIds("EXECUTING", new Set());
  // Execution can't start before plan approval: gate the first executing tasks that have no predecessors.
  for (const a of plan.activities) {
    if (
      a.processGroup === "EXECUTING" &&
      !a.isGate &&
      a.dependencies.length === 0 &&
      !plan.activities.some((c) => c.parentId === a.id)
    ) {
      link0(a, idOf(GATE_KEYS.plan));
    }
  }
  // The control activities run through the delivery, so they begin once the plan is approved (and run until the closure gate).
  link("CHANGE_CONTROL", [idOf(GATE_KEYS.plan)]);
  link("STATUS_REPORTING", [idOf(GATE_KEYS.plan)]);
  link(GATE_KEYS.golive, executing);
  // Delivery activities (those the plan puts AFTER Go-Live Approval, e.g. "Execute Day 1") are
  // never preparation for it. The closing items must wait for them, so the project cannot be
  // "closed" before it has been delivered.
  const delivery = deliveryLeafIds();
  link("LESSONS_LEARNED", [idOf(GATE_KEYS.golive), ...delivery]);
  link("FORMAL_CLOSURE", [idOf(GATE_KEYS.golive), ...delivery]);
  // The closure gate waits for the closing work the plan has of its own too (a post-event survey, a handover).
  const closingWork = plan.activities
    .filter(
      (x) =>
        !x.standardKey &&
        !x.isGate &&
        x.processGroup === "CLOSING" &&
        !plan.activities.some((c) => c.parentId === x.id)
    )
    .map((x) => x.id);
  link(GATE_KEYS.closure, [
    ...[GATE_KEYS.golive, "LESSONS_LEARNED", "FORMAL_CLOSURE"].map(idOf),
    ...closingWork,
  ]);

  /** Leaf, non-gate, non-standard activities that (transitively) depend on Go-Live Approval. */
  function deliveryLeafIds(): string[] {
    const goLive = idOf(GATE_KEYS.golive);
    const reach = new Set<string>([goLive]);
    for (let grew = true; grew;) {
      grew = false;
      for (const x of plan.activities)
        if (!reach.has(x.id) && x.dependencies.some((d) => reach.has(d.predecessorId))) {
          reach.add(x.id);
          grew = true;
        }
    }
    return plan.activities
      .filter(
        (x) =>
          reach.has(x.id) &&
          x.id !== goLive &&
          !x.isGate &&
          !x.standardKey &&
          // Closing work is not delivery: it comes after, and the closure gate waits for it (below).
          x.processGroup !== "CLOSING" &&
          !plan.activities.some((c) => c.parentId === x.id)
      )
      .map((x) => x.id);
  }

  function link0(a: PlanActivity, predId: string) {
    if (a.dependencies.some((d) => d.predecessorId === predId)) return;
    const trial = plan.activities.map((x) =>
      x.id === a.id
        ? {
            ...x,
            dependencies: [
              ...x.dependencies,
              { predecessorId: predId, type: "FS" as const, lagDays: 0 },
            ],
          }
        : x
    );
    if (hasCycleAfter(trial)) return;
    a.dependencies = [...a.dependencies, { predecessorId: predId, type: "FS", lagDays: 0 }];
  }
  function hasCycleAfter(list: PlanActivity[]) {
    return findCycle(list) !== null;
  }
  return plan;
}

/** Standard keys that must be present for a plan to be considered complete. */
export function missingStandardKeys(plan: Plan): string[] {
  const present = new Set(plan.activities.map((a) => a.standardKey));
  return STANDARD_KEYS.filter((k) => !present.has(k));
}
