import { registerMockFixture } from "../providers/mock";
import { fallbackQuestions } from "@/lib/plan/questions";
import { templateDefinitions } from "@/lib/plan/templates";
import type { GenerateWbsOutput } from "../schema/wizard";
import type { TaskDef } from "@/lib/plan/templates/dsl";

/**
 * Mock-provider fixtures for the Phase 3 capabilities. They return plausible,
 * schema-valid output WITHOUT any API key, in the same shape a real model must
 * return, so the full wizard (and the E2E test) exercises the real conversion
 * pipeline (planFromAI -> ensureStandardItems -> validation).
 */
let registered = false;

function wbsFixture(): GenerateWbsOutput {
  // Use the generic template as the source of structure, expressed in AI wire format.
  const def = templateDefinitions().CUSTOM;
  let n = 0;
  const keyOf = new Map<string, string>();
  for (const w of def.workstreams) for (const t of w.tasks) keyOf.set(t.name, `m${++n}`);
  const toActivity = (t: TaskDef, prevKey: string | null) => ({
    key: keyOf.get(t.name)!,
    parentKey: null,
    name: t.name,
    description: t.desc ?? `Mock-generated: ${t.name}`,
    deliverable: t.deliverable,
    processGroup: t.group,
    durationO: t.d[0],
    durationM: t.d[1],
    durationP: t.d[2],
    effortHours: null,
    ownerRole: t.owner,
    isMilestone: !!t.ms,
    isGate: false,
    dependsOn: t.deps
      .map((d) => (d === "^" ? prevKey : (keyOf.get(d) ?? null)))
      .filter((k): k is string => !!k)
      .map((key) => ({ key, type: "FS" as const, lagDays: 0 })),
  });
  return {
    workstreams: def.workstreams.map((w) => {
      let prev: string | null = null;
      return {
        name: w.name,
        description: w.description ?? "",
        activities: w.tasks.map((t) => {
          const a = toActivity(t, prev);
          prev = a.key;
          return a;
        }),
      };
    }),
  };
}

export function registerWizardFixtures() {
  if (registered) return;
  registered = true;
  registerMockFixture("CLARIFYING_QUESTIONS", () => ({ questions: fallbackQuestions("CUSTOM") }));
  registerMockFixture("GENERATE_WBS", wbsFixture);
  registerMockFixture("REGENERATE_SECTION", () => ({
    activities: [
      {
        key: "mock-new-1",
        parentKey: null,
        name: "Mock-generated additional activity",
        description: "Added by the Mock provider for demonstration.",
        deliverable: "Additional deliverable",
        processGroup: "EXECUTING",
        durationO: 1,
        durationM: 2,
        durationP: 4,
        effortHours: null,
        ownerRole: "Delivery Lead",
        isMilestone: false,
        isGate: false,
        dependsOn: [],
      },
    ],
  }));
}
