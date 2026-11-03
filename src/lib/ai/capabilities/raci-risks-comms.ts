import "server-only";
import { runCapability, type AINotice } from "../orchestrator";
import {
  COMMS_PROMPT_VERSION,
  COMMS_SYSTEM,
  RACI_PROMPT_VERSION,
  RACI_SYSTEM,
  RISKS_PROMPT_VERSION,
  RISKS_SYSTEM,
} from "../prompts/raci-risks-comms";
import { registerMockFixture } from "../providers/mock";
import { generateRaciSchema, type GenerateRaciOutput } from "../schema/raci";
import { generateRisksSchema, type GenerateRisksOutput } from "../schema/risks";
import { generateCommPlanSchema, type GenerateCommPlanOutput } from "../schema/comms";
import type { ProjectContext } from "./context";
import type { CallMeta } from "./wizard";
import {
  applyOwnerPolicy,
  completeRaci,
  defaultRaciFor,
  type RaciCell,
  type RaciStakeholder,
  type RaciWorkItem,
} from "@/lib/raci/model";
import { raciFromAI } from "@/lib/raci/from-ai";
import { templateRisks, workstreamOwnerRoles, type RiskRowInput } from "@/lib/risks/model";
import { risksFromAI } from "@/lib/risks/from-ai";
import {
  isProjectManagerName,
  templateComms,
  type CommRowInput,
  type CommStakeholder,
} from "@/lib/comms/model";
import { commsFromAI } from "@/lib/comms/from-ai";

/**
 * Phase 6 capabilities. The model never sees a database id: activities, stakeholders and
 * workstreams are given short keys ("a1", "s2", "w3") and the answer is mapped back through those
 * keys, so it cannot name anything that is not in this project. Every answer is then repaired by
 * deterministic code, so the saved result always obeys the rules (one Accountable per activity, two
 * to four risks per workstream, every stakeholder in the communication plan).
 */

const keyed = <T>(items: readonly T[], prefix: string) =>
  items.map((item, i) => ({ key: `${prefix}${i + 1}`, item }));
const brief = (ctx: ProjectContext) => ({
  name: ctx.name,
  description: ctx.description,
  type: ctx.type,
  scale: ctx.scale,
  department: ctx.department,
  constraints: ctx.constraints,
});
const json = (v: unknown) => JSON.stringify(v, null, 1);

export interface GovernanceResult<T> {
  data: T;
  notes: string[];
  source: "ai" | "template";
  notice?: AINotice;
  provider?: string;
}

// ---------------------------------------------------------------------------------------------
// generateRACI
// ---------------------------------------------------------------------------------------------

export interface RaciStakeholderInput extends RaciStakeholder {
  roleTitle: string;
}

export async function generateRACI(
  ctx: ProjectContext,
  input: { items: RaciWorkItem[]; stakeholders: RaciStakeholderInput[] },
  meta: CallMeta
): Promise<GovernanceResult<RaciCell[]>> {
  const acts = keyed(input.items, "a");
  const sts = keyed(input.stakeholders, "s");
  const activityKeys = new Map(acts.map((a) => [a.key, a.item.id]));
  const stakeholderKeys = new Map(sts.map((s) => [s.key, s.item.id]));
  const keyOfStakeholder = new Map(sts.map((s) => [s.item.id, s.key]));
  const message = json({
    project: brief(ctx),
    stakeholders: sts.map((s) => ({
      key: s.key,
      name: s.item.name,
      roleOnProject: s.item.roleTitle,
      quadrant: s.item.quadrant,
    })),
    activities: acts.map((a) => ({
      key: a.key,
      wbsCode: a.item.wbsCode,
      name: a.item.name,
      ownerRole: a.item.ownerRole,
      isGate: a.item.isGate,
      isPmbokArtifact: !!a.item.standardKey,
      approver: a.item.approverStakeholderId
        ? (keyOfStakeholder.get(a.item.approverStakeholderId) ?? null)
        : null,
    })),
  });
  let notes: string[] = [];
  const r = await runCapability<GenerateRaciOutput, { cells: RaciCell[]; notes: string[] }>({
    ...meta,
    capability: "GENERATE_RACI",
    promptVersion: RACI_PROMPT_VERSION,
    system: RACI_SYSTEM,
    messages: [{ role: "user", content: message }],
    schema: generateRaciSchema,
    schemaName: "raci",
    finalize: (out) => {
      const mapped = raciFromAI(out, activityKeys, stakeholderKeys);
      if (mapped.cells.length === 0)
        throw new Error(
          "None of the rows referred to activities and stakeholders in the context. Use the keys given."
        );
      const repaired = completeRaci(input.items, input.stakeholders, mapped.cells);
      // A model that made the Sponsor Responsible for day-to-day work gets the default for that activity.
      const policed = applyOwnerPolicy(input.items, input.stakeholders, repaired.cells);
      repaired.cells = policed.cells;
      repaired.repairs.push(...policed.repairs);
      return { cells: repaired.cells, notes: [...mapped.notes, ...repaired.repairs] };
    },
    template: () => ({ cells: defaultRaciFor(input.items, input.stakeholders), notes: [] }),
  });
  notes = r.data.notes;
  return r.source === "ai"
    ? { data: r.data.cells, notes, source: "ai", provider: r.providerId }
    : { data: r.data.cells, notes, source: "template", notice: r.notice };
}

// ---------------------------------------------------------------------------------------------
// generateRisks
// ---------------------------------------------------------------------------------------------

export async function generateRisks(
  ctx: ProjectContext,
  input: {
    workstreams: { id: string; name: string }[];
    activities: {
      id: string;
      wbsCode: string;
      name: string;
      workstreamId: string;
      ownerRole?: string | null;
    }[];
  },
  meta: CallMeta
): Promise<GovernanceResult<RiskRowInput[]>> {
  const ownerRoles = workstreamOwnerRoles(input.activities);
  const ws = keyed(input.workstreams, "w");
  const acts = keyed(input.activities, "a");
  const workstreamKeys = new Map(ws.map((w) => [w.key, w.item.id]));
  const activityKeys = new Map(acts.map((a) => [a.key, a.item.id]));
  const wsKey = new Map(ws.map((w) => [w.item.id, w.key]));
  const message = json({
    project: brief(ctx),
    workstreams: ws.map((w) => ({ key: w.key, name: w.item.name })),
    activities: acts.map((a) => ({
      key: a.key,
      wbsCode: a.item.wbsCode,
      name: a.item.name,
      workstream: wsKey.get(a.item.workstreamId) ?? null,
    })),
  });
  const r = await runCapability<GenerateRisksOutput, { rows: RiskRowInput[]; notes: string[] }>({
    ...meta,
    capability: "GENERATE_RISKS",
    promptVersion: RISKS_PROMPT_VERSION,
    system: RISKS_SYSTEM,
    messages: [{ role: "user", content: message }],
    schema: generateRisksSchema,
    schemaName: "risks",
    finalize: (out) => {
      const mapped = risksFromAI(out, workstreamKeys, activityKeys, input.workstreams, ownerRoles);
      if (mapped.rows.length === 0)
        throw new Error(
          "No risk referred to a workstream in the context. Use the workstream keys given."
        );
      return mapped;
    },
    template: () => ({ rows: templateRisks(input.workstreams, ownerRoles), notes: [] }),
  });
  return r.source === "ai"
    ? { data: r.data.rows, notes: r.data.notes, source: "ai", provider: r.providerId }
    : { data: r.data.rows, notes: r.data.notes, source: "template", notice: r.notice };
}

// ---------------------------------------------------------------------------------------------
// generateCommPlan
// ---------------------------------------------------------------------------------------------

export interface CommStakeholderInput extends CommStakeholder {
  roleTitle: string;
  power: number;
  interest: number;
  attitude: string;
}

export async function generateCommPlan(
  ctx: ProjectContext,
  input: { stakeholders: CommStakeholderInput[] },
  meta: CallMeta
): Promise<GovernanceResult<CommRowInput[]>> {
  // The Project Manager runs the plan: not an audience of it.
  const audience = input.stakeholders.filter((s) => !isProjectManagerName(s.name));
  const sts = keyed(audience, "s");
  const stakeholderKeys = new Map(sts.map((s) => [s.key, s.item.id]));
  const message = json({
    project: brief(ctx),
    stakeholders: sts.map((s) => ({
      key: s.key,
      name: s.item.name,
      roleOnProject: s.item.roleTitle,
      external: s.item.isExternal,
      quadrant: s.item.quadrant,
      power: s.item.power,
      interest: s.item.interest,
      attitude: s.item.attitude,
      concerns: s.item.concerns,
    })),
  });
  const r = await runCapability<GenerateCommPlanOutput, { rows: CommRowInput[]; notes: string[] }>({
    ...meta,
    capability: "GENERATE_COMM_PLAN",
    promptVersion: COMMS_PROMPT_VERSION,
    system: COMMS_SYSTEM,
    messages: [{ role: "user", content: message }],
    schema: generateCommPlanSchema,
    schemaName: "comm_plan",
    finalize: (out) => commsFromAI(out, stakeholderKeys, audience),
    template: () => ({ rows: templateComms(audience), notes: [] }),
  });
  return r.source === "ai"
    ? { data: r.data.rows, notes: r.data.notes, source: "ai", provider: r.providerId }
    : { data: r.data.rows, notes: r.data.notes, source: "template", notice: r.notice };
}

// ---------------------------------------------------------------------------------------------
// Mock provider fixtures: schema-valid output with no API key, in the same key-based shape a real
// model must return. They name more keys than any one project has; unknown keys are dropped and the
// repair step fills the rest, which also exercises the real pipeline end to end.
// ---------------------------------------------------------------------------------------------

registerMockFixture("GENERATE_RACI", (): GenerateRaciOutput => ({
  rows: Array.from({ length: 200 }, (_, i) => ({
    activity: `a${i + 1}`,
    accountable: "s2",
    responsible: ["s1"],
    consulted: [],
    informed: [],
  })),
}));

registerMockFixture("GENERATE_RISKS", (): GenerateRisksOutput => ({
  risks: Array.from({ length: 28 }, (_, i) => ({
    workstream: `w${Math.floor(i / 2) + 1}`,
    title: i % 2 === 0 ? "Work in this area overruns" : "Key people are unavailable",
    description: "Mock-generated risk for demonstration.",
    category: i % 2 === 0 ? ("SCHEDULE" as const) : ("RESOURCE" as const),
    cause: "Mock cause.",
    likelihood: 3,
    impact: i % 2 === 0 ? 4 : 3,
    strategy: "MITIGATE" as const,
    mitigationActions: "Track weekly and keep a named backup.",
    ownerRole: "Project Manager",
    trigger: "A task falls behind.",
    activities: [`a${i + 1}`],
  })),
}));

registerMockFixture("GENERATE_COMM_PLAN", (): GenerateCommPlanOutput => ({
  items: [
    {
      stakeholder: "s1",
      audience: "Stakeholder 1",
      information: "Progress, decisions needed and risks.",
      format: "Status meeting",
      frequency: "Weekly",
      channel: "Video call",
      ownerRole: "Project Manager",
      recurringMeeting: true,
    },
    {
      stakeholder: null,
      audience: "Project team",
      information: "Priorities, blockers and deadlines.",
      format: "Team meeting",
      frequency: "Weekly",
      channel: "Meeting or video call",
      ownerRole: "Project Manager",
      recurringMeeting: true,
    },
  ],
}));
