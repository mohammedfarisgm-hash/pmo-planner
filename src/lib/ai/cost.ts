import "server-only";
import { prisma } from "@/lib/db/prisma";
import type { ProviderId, Usage } from "./types";

/** Pure cost math. Prices are per million tokens and always come from admin-entered config. */
export function computeCostUsd(
  usage: Usage,
  pricing: { inputCostPerM: number; outputCostPerM: number } | null
): number | null {
  if (!pricing) return null; // unknown price: record tokens, not a made-up cost
  return (
    (usage.inputTokens / 1_000_000) * pricing.inputCostPerM +
    (usage.outputTokens / 1_000_000) * pricing.outputCostPerM
  );
}

export async function getPricing(organizationId: string, providerId: ProviderId, modelId: string) {
  const p = await prisma.aIModelPricing.findUnique({
    where: { organizationId_providerId_modelId: { organizationId, providerId, modelId } },
  });
  return p
    ? { inputCostPerM: Number(p.inputCostPerM), outputCostPerM: Number(p.outputCostPerM) }
    : null;
}

export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Month-to-date successful usage for one provider in one org. */
export async function monthlyUsage(
  organizationId: string,
  providerId: ProviderId,
  now = new Date()
) {
  const agg = await prisma.aIGenerationLog.aggregate({
    where: { organizationId, providerId, success: true, createdAt: { gte: monthStart(now) } },
    _sum: { estimatedCostUsd: true, tokensIn: true, tokensOut: true },
  });
  return {
    costUsd: Number(agg._sum.estimatedCostUsd ?? 0),
    tokens: (agg._sum.tokensIn ?? 0) + (agg._sum.tokensOut ?? 0),
  };
}

/** Pure cap check, so the policy is unit-testable without a database. */
export function capExceeded(
  used: { costUsd: number; tokens: number },
  caps: { monthlyCapUsd?: number; monthlyTokenCap?: number }
): "cost" | "tokens" | null {
  if (caps.monthlyCapUsd != null && used.costUsd >= caps.monthlyCapUsd) return "cost";
  if (caps.monthlyTokenCap != null && used.tokens >= caps.monthlyTokenCap) return "tokens";
  return null;
}
