import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { decryptJson, encryptJson, maskSecret } from "@/lib/crypto/encryption";
import { writeAudit } from "@/lib/audit/audit";
import { assertOrgPermission } from "@/lib/auth/permissions";
import { createProvider } from "@/lib/ai/providers";
import { rowToTarget } from "@/lib/ai/config";
import { monthStart } from "@/lib/ai/cost";
import { CAPABILITIES, PROVIDER_IDS, type Credentials, type ProviderId } from "@/lib/ai/types";
import { AI_PROVIDER_LABELS, labelOf as enumLabel } from "@/lib/labels";
import type { Actor } from "@/server/accounts";

const providerName = (id: string) => enumLabel(AI_PROVIDER_LABELS, id);

const nullableText = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

export const providerConfigSchema = z.object({
  providerId: z.enum(PROVIDER_IDS),
  enabled: z.boolean(),
  /** Secret fields. Omit (or send empty) to keep the stored value; they are never returned. */
  apiKey: z.string().max(2000).optional(),
  accessKeyId: z.string().max(500).optional(),
  secretAccessKey: z.string().max(2000).optional(),
  sessionToken: z.string().max(4000).optional(),
  baseUrl: nullableText,
  endpoint: nullableText,
  region: nullableText,
  deployment: nullableText,
  apiVersion: nullableText,
  defaultModel: nullableText,
  temperature: z.number().min(0).max(2).nullable().optional(),
  maxTokens: z.number().int().min(1).max(1_000_000).nullable().optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).nullable().optional(),
  monthlyCapUsd: z.number().min(0).nullable().optional(),
  monthlyTokenCap: z.number().int().min(0).nullable().optional(),
});
export type ProviderConfigInput = z.infer<typeof providerConfigSchema>;

/** What the browser is allowed to see about a provider. Contains no secret material. */
export interface ProviderConfigView {
  providerId: ProviderId;
  configured: boolean;
  enabled: boolean;
  isOrgDefault: boolean;
  chainOrder: number | null;
  hasCredentials: boolean;
  credentialHint: string | null;
  baseUrl: string | null;
  endpoint: string | null;
  region: string | null;
  deployment: string | null;
  apiVersion: string | null;
  defaultModel: string | null;
  temperature: number | null;
  maxTokens: number | null;
  timeoutMs: number | null;
  monthlyCapUsd: number | null;
  monthlyTokenCap: number | null;
}

type Row = NonNullable<Awaited<ReturnType<typeof prisma.aIProviderConfig.findFirst>>>;

function toView(providerId: ProviderId, row: Row | null): ProviderConfigView {
  return {
    providerId,
    configured: !!row,
    enabled: row?.enabled ?? false,
    isOrgDefault: row?.isOrgDefault ?? false,
    chainOrder: row?.chainOrder ?? null,
    hasCredentials: !!row?.encryptedCredentials,
    credentialHint: row?.credentialHint ?? null,
    baseUrl: row?.baseUrl ?? null,
    endpoint: row?.endpoint ?? null,
    region: row?.region ?? null,
    deployment: row?.deployment ?? null,
    apiVersion: row?.apiVersion ?? null,
    defaultModel: row?.defaultModel ?? null,
    temperature: row?.temperature != null ? Number(row.temperature) : null,
    maxTokens: row?.maxTokens ?? null,
    timeoutMs: row?.timeoutMs ?? null,
    monthlyCapUsd: row?.monthlyCapUsd != null ? Number(row.monthlyCapUsd) : null,
    monthlyTokenCap: row?.monthlyTokenCap ?? null,
  };
}

/** Audit-safe snapshot: metadata only, never credentials. */
function auditShape(v: ProviderConfigView) {
  return { ...v };
}

export async function listProviderConfigs(actor: Actor): Promise<ProviderConfigView[]> {
  assertOrgPermission(actor.role, "org:manage_ai");
  const rows = await prisma.aIProviderConfig.findMany({
    where: { organizationId: actor.organizationId },
  });
  const byId = new Map(rows.map((r) => [r.providerId, r]));
  return PROVIDER_IDS.filter((p) => p !== "MOCK").map((p) => toView(p, byId.get(p) ?? null));
}

export async function saveProviderConfig(actor: Actor, input: ProviderConfigInput) {
  assertOrgPermission(actor.role, "org:manage_ai");
  const d = providerConfigSchema.parse(input);
  const existing = await prisma.aIProviderConfig.findUnique({
    where: {
      organizationId_providerId: { organizationId: actor.organizationId, providerId: d.providerId },
    },
  });

  // Merge secrets: a blank field keeps the stored value. Only the merged blob is encrypted.
  let creds: Credentials = existing?.encryptedCredentials
    ? decryptJson<Credentials>(existing.encryptedCredentials)
    : {};
  const nextCreds: Credentials = { ...creds };
  for (const k of ["apiKey", "accessKeyId", "secretAccessKey", "sessionToken"] as const) {
    if (d[k] && d[k]!.trim()) nextCreds[k] = d[k]!.trim();
  }
  creds = nextCreds;
  const hasAny = Object.values(creds).some(Boolean);
  const hintSource = creds.apiKey ?? creds.accessKeyId;

  const data = {
    enabled: d.enabled,
    encryptedCredentials: hasAny ? encryptJson(creds) : null,
    credentialHint: hintSource ? maskSecret(hintSource) : null,
    baseUrl: d.baseUrl ?? null,
    endpoint: d.endpoint ?? null,
    region: d.region ?? null,
    deployment: d.deployment ?? null,
    apiVersion: d.apiVersion ?? null,
    defaultModel: d.defaultModel ?? null,
    temperature: d.temperature ?? null,
    maxTokens: d.maxTokens ?? null,
    timeoutMs: d.timeoutMs ?? 60_000,
    monthlyCapUsd: d.monthlyCapUsd ?? null,
    monthlyTokenCap: d.monthlyTokenCap ?? null,
  };

  return prisma.$transaction(async (tx) => {
    const row = await tx.aIProviderConfig.upsert({
      where: {
        organizationId_providerId: {
          organizationId: actor.organizationId,
          providerId: d.providerId,
        },
      },
      create: { organizationId: actor.organizationId, providerId: d.providerId, ...data },
      update: data,
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "AIProviderConfig",
        entityId: row.id,
        action: existing ? "UPDATE" : "CREATE",
        before: existing ? auditShape(toView(d.providerId, existing)) : undefined,
        after: auditShape(toView(d.providerId, row)),
      },
      tx
    );
    return toView(d.providerId, row);
  });
}

export async function removeProviderConfig(actor: Actor, providerId: ProviderId) {
  assertOrgPermission(actor.role, "org:manage_ai");
  const existing = await prisma.aIProviderConfig.findUnique({
    where: { organizationId_providerId: { organizationId: actor.organizationId, providerId } },
  });
  if (!existing) return;
  await prisma.$transaction(async (tx) => {
    await tx.aIProviderConfig.delete({ where: { id: existing.id } });
    await tx.aICapabilityRouting.deleteMany({
      where: { organizationId: actor.organizationId, providerId },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "AIProviderConfig",
        entityId: existing.id,
        action: "DELETE",
        before: auditShape(toView(providerId, existing)),
      },
      tx
    );
  });
}

async function loadTarget(actor: Actor, providerId: ProviderId) {
  const row = await prisma.aIProviderConfig.findUnique({
    where: { organizationId_providerId: { organizationId: actor.organizationId, providerId } },
  });
  if (!row) return null;
  return rowToTarget(row, row.defaultModel ?? "unset");
}

/** "Test connection": never throws, never echoes credentials. */
export async function testProviderConnection(actor: Actor, providerId: ProviderId) {
  assertOrgPermission(actor.role, "org:manage_ai");
  const resolved = await loadTarget(actor, providerId);
  if (!resolved) return { ok: false, error: "Save the provider settings first.", latencyMs: 0 };
  try {
    return await createProvider(resolved.target).testConnection();
  } catch (e) {
    return { ok: false, error: (e as Error).message, latencyMs: 0 };
  }
}

/** Live model list from the provider's list-models API. Failure returns an empty list + message. */
export async function listProviderModels(actor: Actor, providerId: ProviderId) {
  assertOrgPermission(actor.role, "org:manage_ai");
  const resolved = await loadTarget(actor, providerId);
  if (!resolved) return { models: [], error: "Save the provider settings first." };
  try {
    return {
      models: await createProvider(resolved.target).listModels(),
      error: null as string | null,
    };
  } catch (e) {
    return { models: [], error: (e as Error).message };
  }
}

// ----- org default + fallback chain -----

export const chainSchema = z.object({
  defaultProvider: z.enum(PROVIDER_IDS).nullable(),
  /** Providers tried after the default, in order. */
  fallbacks: z.array(z.enum(PROVIDER_IDS)).max(8),
  allowPmOverride: z.boolean(),
});

export async function saveChain(actor: Actor, input: z.infer<typeof chainSchema>) {
  assertOrgPermission(actor.role, "org:manage_ai");
  const d = chainSchema.parse(input);
  const rows = await prisma.aIProviderConfig.findMany({
    where: { organizationId: actor.organizationId },
  });
  const have = new Set(rows.map((r) => r.providerId));
  const wanted = [d.defaultProvider, ...d.fallbacks].filter((p): p is ProviderId => !!p);
  for (const p of wanted) {
    if (!have.has(p)) throw new Error(`Configure ${p} before using it in the chain`);
  }
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: actor.organizationId } });
  await prisma.$transaction(async (tx) => {
    await tx.aIProviderConfig.updateMany({
      where: { organizationId: actor.organizationId },
      data: { isOrgDefault: false, chainOrder: null },
    });
    if (d.defaultProvider) {
      await tx.aIProviderConfig.update({
        where: {
          organizationId_providerId: {
            organizationId: actor.organizationId,
            providerId: d.defaultProvider,
          },
        },
        data: { isOrgDefault: true },
      });
    }
    let order = 1;
    for (const p of d.fallbacks) {
      if (p === d.defaultProvider) continue;
      await tx.aIProviderConfig.update({
        where: {
          organizationId_providerId: { organizationId: actor.organizationId, providerId: p },
        },
        data: { chainOrder: order++ },
      });
    }
    await tx.organization.update({
      where: { id: actor.organizationId },
      data: { aiAllowPmOverride: d.allowPmOverride },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "AIProviderConfig",
        entityId: "chain",
        action: "UPDATE",
        before: { allowPmOverride: org.aiAllowPmOverride },
        after: {
          defaultProvider: d.defaultProvider,
          fallbacks: d.fallbacks,
          allowPmOverride: d.allowPmOverride,
        },
      },
      tx
    );
  });
}

// ----- per-capability routing -----

export const routingSchema = z.object({
  capability: z.enum(CAPABILITIES),
  /** Ordered: index 0 = primary, then fallbacks. Empty = use the org default chain. */
  targets: z
    .array(
      z.object({ providerId: z.enum(PROVIDER_IDS), modelId: z.string().trim().max(300).nullable() })
    )
    .max(6),
});

export async function saveRouting(actor: Actor, input: z.infer<typeof routingSchema>) {
  assertOrgPermission(actor.role, "org:manage_ai");
  const d = routingSchema.parse(input);
  const before = await prisma.aICapabilityRouting.findMany({
    where: { organizationId: actor.organizationId, capability: d.capability },
    orderBy: { fallbackOrder: "asc" },
  });
  await prisma.$transaction(async (tx) => {
    await tx.aICapabilityRouting.deleteMany({
      where: { organizationId: actor.organizationId, capability: d.capability },
    });
    if (d.targets.length) {
      await tx.aICapabilityRouting.createMany({
        data: d.targets.map((t, i) => ({
          organizationId: actor.organizationId,
          capability: d.capability,
          providerId: t.providerId,
          modelId: t.modelId || null,
          fallbackOrder: i,
        })),
      });
    }
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "AICapabilityRouting",
        entityId: d.capability,
        action: "UPDATE",
        before: before.map((b) => ({ providerId: b.providerId, modelId: b.modelId })),
        after: d.targets,
      },
      tx
    );
  });
}

export async function listRouting(actor: Actor) {
  assertOrgPermission(actor.role, "org:manage_ai");
  return prisma.aICapabilityRouting.findMany({
    where: { organizationId: actor.organizationId },
    orderBy: [{ capability: "asc" }, { fallbackOrder: "asc" }],
    select: { capability: true, providerId: true, modelId: true, fallbackOrder: true },
  });
}

// ----- pricing -----

export const pricingSchema = z.object({
  providerId: z.enum(PROVIDER_IDS),
  modelId: z.string().trim().min(1).max(300),
  inputCostPerM: z.number().min(0).max(100_000),
  outputCostPerM: z.number().min(0).max(100_000),
});

export async function savePricing(actor: Actor, input: z.infer<typeof pricingSchema>) {
  assertOrgPermission(actor.role, "org:manage_ai");
  const d = pricingSchema.parse(input);
  const key = {
    organizationId: actor.organizationId,
    providerId: d.providerId,
    modelId: d.modelId,
  };
  const before = await prisma.aIModelPricing.findUnique({
    where: { organizationId_providerId_modelId: key },
  });
  await prisma.$transaction(async (tx) => {
    const row = await tx.aIModelPricing.upsert({
      where: { organizationId_providerId_modelId: key },
      create: { ...key, inputCostPerM: d.inputCostPerM, outputCostPerM: d.outputCostPerM },
      update: { inputCostPerM: d.inputCostPerM, outputCostPerM: d.outputCostPerM },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "AIModelPricing",
        entityId: row.id,
        action: before ? "UPDATE" : "CREATE",
        before: before
          ? {
              inputCostPerM: Number(before.inputCostPerM),
              outputCostPerM: Number(before.outputCostPerM),
            }
          : undefined,
        after: { ...d },
      },
      tx
    );
  });
}

export async function removePricing(actor: Actor, id: string) {
  assertOrgPermission(actor.role, "org:manage_ai");
  const row = await prisma.aIModelPricing.findFirst({
    where: { id, organizationId: actor.organizationId },
  });
  if (!row) return;
  await prisma.$transaction(async (tx) => {
    await tx.aIModelPricing.delete({ where: { id } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "AIModelPricing",
        entityId: id,
        action: "DELETE",
        before: { providerId: row.providerId, modelId: row.modelId },
      },
      tx
    );
  });
}

/** Whether project managers may pick the provider for a generation. Org Admin only, like the rest of the AI page. */
export async function getAiPolicy(actor: Actor): Promise<{ allowPmOverride: boolean }> {
  assertOrgPermission(actor.role, "org:manage_ai");
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: actor.organizationId },
    select: { aiAllowPmOverride: true },
  });
  return { allowPmOverride: org.aiAllowPmOverride };
}

export async function listPricing(actor: Actor) {
  assertOrgPermission(actor.role, "org:manage_ai");
  const rows = await prisma.aIModelPricing.findMany({
    where: { organizationId: actor.organizationId },
    orderBy: [{ providerId: "asc" }, { modelId: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id,
    providerId: r.providerId,
    modelId: r.modelId,
    inputCostPerM: Number(r.inputCostPerM),
    outputCostPerM: Number(r.outputCostPerM),
  }));
}

// ----- usage dashboard -----

export interface UsageRow {
  key: string;
  label: string;
  calls: number;
  failures: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export async function getUsageReport(actor: Actor, month: Date = new Date()) {
  assertOrgPermission(actor.role, "org:view_ai_usage");
  const from = monthStart(month);
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const logs = await prisma.aIGenerationLog.findMany({
    where: { organizationId: actor.organizationId, createdAt: { gte: from, lt: to } },
    select: {
      providerId: true,
      modelId: true,
      userId: true,
      success: true,
      tokensIn: true,
      tokensOut: true,
      estimatedCostUsd: true,
      fallbackUsed: true,
    },
  });
  const users = await prisma.user.findMany({
    where: { organizationId: actor.organizationId },
    select: { id: true, name: true },
  });
  const names = new Map(users.map((u) => [u.id, u.name]));
  const group = (
    keyOf: (l: (typeof logs)[number]) => string,
    labelOf: (k: string) => string
  ): UsageRow[] => {
    const m = new Map<string, UsageRow>();
    for (const l of logs) {
      const k = keyOf(l);
      const r = m.get(k) ?? {
        key: k,
        label: labelOf(k),
        calls: 0,
        failures: 0,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
      };
      r.calls += 1;
      if (!l.success) r.failures += 1;
      r.tokensIn += l.tokensIn ?? 0;
      r.tokensOut += l.tokensOut ?? 0;
      r.costUsd += Number(l.estimatedCostUsd ?? 0);
      m.set(k, r);
    }
    return [...m.values()].sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls);
  };
  const caps = await prisma.aIProviderConfig.findMany({
    where: { organizationId: actor.organizationId },
    select: { providerId: true, monthlyCapUsd: true, monthlyTokenCap: true },
  });
  return {
    month: from.toISOString().slice(0, 7),
    byProvider: group(
      (l) => l.providerId,
      (k) => providerName(k)
    ),
    byModel: group(
      (l) => `${l.providerId}/${l.modelId}`,
      (k) => {
        const [provider, ...model] = k.split("/");
        return `${providerName(provider)} / ${model.join("/")}`;
      }
    ),
    byUser: group(
      (l) => l.userId ?? "system",
      (k) => names.get(k) ?? (k === "system" ? "System" : "Unknown user")
    ),
    fallbackCalls: logs.filter((l) => l.fallbackUsed).length,
    totalCalls: logs.length,
    caps: caps.map((c) => ({
      providerId: c.providerId,
      monthlyCapUsd: c.monthlyCapUsd != null ? Number(c.monthlyCapUsd) : null,
      monthlyTokenCap: c.monthlyTokenCap,
    })),
  };
}
