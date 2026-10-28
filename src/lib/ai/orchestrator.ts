import "server-only";
import type { ZodType } from "zod";
import { prisma } from "@/lib/db/prisma";
import { resolveChain, type ChainOptions, type ResolvedTarget } from "./config";
import { capExceeded, computeCostUsd, getPricing, monthlyUsage } from "./cost";
import { AIValidationError, classifyError, ProviderError } from "./errors";
import { correctionMessages } from "./json";
import { createProvider } from "./providers";
import { enforceRateLimit } from "./rate-limit";
import { withTransientRetry, type RetryOptions } from "./retry";
import type { CapabilityId, LLMProvider, Msg, ProviderId, Usage } from "./types";

/** Validation failures get this many corrective retries on the same model. */
export const MAX_VALIDATION_RETRIES = 2;

export interface LogEntry {
  organizationId: string;
  projectId?: string | null;
  userId?: string | null;
  capability: CapabilityId;
  providerId: ProviderId;
  modelId: string;
  promptVersion: string;
  usage?: Usage;
  costUsd?: number | null;
  latencyMs: number;
  success: boolean;
  fallbackUsed: boolean;
  errorMessage?: string;
}

/** Everything the orchestrator touches outside itself, so policy is testable. */
export interface Deps {
  resolveChain: (o: ChainOptions) => Promise<ResolvedTarget[]>;
  createProvider: (t: ResolvedTarget["target"]) => LLMProvider;
  getUsage: (orgId: string, providerId: ProviderId) => Promise<{ costUsd: number; tokens: number }>;
  getPricing: (
    orgId: string,
    providerId: ProviderId,
    model: string
  ) => Promise<{ inputCostPerM: number; outputCostPerM: number } | null>;
  writeLog: (e: LogEntry) => Promise<void>;
  rateLimit: (orgId: string, userId?: string | null) => void | Promise<void>;
  allowPmOverride: (orgId: string) => Promise<boolean>;
  /** Overrides for 429/503 backoff (tests inject a fake sleep); defaults come from AI_RETRY_* env vars. */
  retry?: RetryOptions;
}

export const realDeps: Deps = {
  resolveChain,
  createProvider,
  getUsage: monthlyUsage,
  getPricing,
  rateLimit: (orgId, userId) => enforceRateLimit(orgId, userId),
  allowPmOverride: async (orgId) =>
    (
      await prisma.organization.findUnique({
        where: { id: orgId },
        select: { aiAllowPmOverride: true },
      })
    )?.aiAllowPmOverride ?? false,
  writeLog: async (e) => {
    await prisma.aIGenerationLog.create({
      data: {
        organizationId: e.organizationId,
        projectId: e.projectId ?? null,
        userId: e.userId ?? null,
        capability: e.capability,
        providerId: e.providerId,
        modelId: e.modelId,
        promptVersion: e.promptVersion,
        tokensIn: e.usage?.inputTokens ?? null,
        tokensOut: e.usage?.outputTokens ?? null,
        estimatedCostUsd: e.costUsd ?? null,
        latencyMs: e.latencyMs,
        success: e.success,
        fallbackUsed: e.fallbackUsed,
        errorMessage: e.errorMessage?.slice(0, 2000) ?? null,
      },
    });
  },
};

export interface RunRequest<T, R = T> {
  organizationId: string;
  userId?: string | null;
  projectId?: string | null;
  capability: CapabilityId;
  promptVersion: string;
  system: string;
  messages: Msg[];
  schema: ZodType<T>;
  schemaName?: string;
  /** Built-in, no-AI result used when every provider fails or none is configured. */
  template: () => R;
  /**
   * Optional post-processing of the schema-valid model output (e.g. convert to our plan model and
   * check domain rules). Throw any Error to reject the answer: it is sent back to the model as a
   * validation failure, exactly like a schema error.
   */
  finalize?: (data: T) => R;
  override?: { providerId: ProviderId; model?: string } | null;
  signal?: AbortSignal;
  /** Progress hook for the UI stream ("Generating workstreams..."). */
  onProgress?: (message: string) => void;
}

export type RunResult<R> =
  | {
      source: "ai";
      data: R;
      providerId: ProviderId;
      model: string;
      usage: Usage;
      fallbackUsed: boolean;
    }
  | { source: "template"; data: R; notice: AINotice };

export type AINotice =
  { code: "NOT_CONFIGURED"; message: string } | { code: "ALL_FAILED"; message: string };

const NOT_CONFIGURED_MESSAGE =
  "Configure an AI provider (Admin > AI Providers) to get AI-generated plans. Showing the built-in template instead.";

function timeoutSignal(
  ms: number,
  outer?: AbortSignal
): { signal: AbortSignal; clear: () => void } {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("timed out")), ms);
  const onAbort = () => ctrl.abort(outer?.reason);
  outer?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: ctrl.signal,
    clear: () => {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onAbort);
    },
  };
}

/**
 * Runs one capability through the org's provider chain.
 *
 *  - per-user / per-org rate limit (throws RateLimitError)
 *  - for each target in the chain: skip if its monthly cap is hit, else call it;
 *    on schema-validation failure retry up to MAX_VALIDATION_RETRIES times,
 *    sending the validation error back to the model; any provider error or
 *    exhausted retries moves on to the next target
 *  - if nothing succeeds: the built-in template, with a friendly notice
 *  - every attempt is written to AIGenerationLog
 */
export async function runCapability<T, R = T>(
  req: RunRequest<T, R>,
  deps: Deps = realDeps
): Promise<RunResult<R>> {
  await deps.rateLimit(req.organizationId, req.userId);

  const allowOverride = req.override ? await deps.allowPmOverride(req.organizationId) : false;
  const chain = await deps.resolveChain({
    organizationId: req.organizationId,
    capability: req.capability,
    override: req.override,
    allowOverride,
  });
  if (chain.length === 0) {
    return {
      source: "template",
      data: req.template(),
      notice: { code: "NOT_CONFIGURED", message: NOT_CONFIGURED_MESSAGE },
    };
  }

  const failures: string[] = [];
  for (let i = 0; i < chain.length; i++) {
    const t = chain[i];
    const base = {
      organizationId: req.organizationId,
      projectId: req.projectId,
      userId: req.userId,
      capability: req.capability,
      providerId: t.target.providerId,
      modelId: t.model,
      promptVersion: req.promptVersion,
      fallbackUsed: i > 0,
    };
    const fail = async (latencyMs: number, message: string) => {
      failures.push(`${t.target.providerId}: ${message}`);
      await deps.writeLog({ ...base, latencyMs, success: false, errorMessage: message });
    };

    // Monthly cap (cost or tokens) per provider.
    const used = await deps.getUsage(req.organizationId, t.target.providerId);
    const hit = capExceeded(used, {
      monthlyCapUsd: t.monthlyCapUsd,
      monthlyTokenCap: t.monthlyTokenCap,
    });
    if (hit) {
      await fail(0, `Monthly ${hit} cap reached`);
      continue;
    }

    let provider: LLMProvider;
    try {
      provider = deps.createProvider(t.target);
    } catch (e) {
      await fail(0, (e as Error).message);
      continue;
    }

    req.onProgress?.(`Contacting ${t.target.providerId}...`);
    let messages = req.messages;
    for (let attempt = 0; attempt <= MAX_VALIDATION_RETRIES; attempt++) {
      const started = Date.now();
      try {
        // 429/503 are waited out here (backoff, Retry-After) and are NOT validation failures:
        // they use neither the validation retries nor, unless they persist, a fallback provider.
        const { data, usage } = await withTransientRetry(
          async () => {
            // A fresh timeout per try, so time spent waiting does not eat the request's budget.
            const { signal, clear } = timeoutSignal(t.timeoutMs, req.signal);
            try {
              return await provider.generateStructured({
                system: req.system,
                messages,
                schema: req.schema,
                schemaName: req.schemaName,
                model: t.model,
                temperature: t.temperature,
                maxTokens: t.maxTokens,
                signal,
                cacheSystem: provider.capabilities.promptCaching,
                capability: req.capability,
              });
            } finally {
              clear();
            }
          },
          {
            ...deps.retry,
            signal: req.signal,
            onRetry: ({ retry, waitMs }) =>
              req.onProgress?.(
                `${t.target.providerId} is busy, retrying in ${Math.ceil(waitMs / 1000)}s (${retry})...`
              ),
          }
        );
        const latencyMs = Date.now() - started;
        // Domain-level checks. A failure here is treated like a schema failure: retried with the error sent back.
        let result: R;
        try {
          result = req.finalize ? req.finalize(data) : (data as unknown as R);
        } catch (fe) {
          throw new AIValidationError((fe as Error).message, JSON.stringify(data).slice(0, 20000));
        }
        const costUsd = computeCostUsd(
          usage,
          await deps.getPricing(req.organizationId, t.target.providerId, t.model)
        );
        await deps.writeLog({ ...base, usage, costUsd, latencyMs, success: true });
        return {
          source: "ai",
          data: result,
          providerId: t.target.providerId,
          model: t.model,
          usage,
          fallbackUsed: i > 0,
        };
      } catch (e) {
        const latencyMs = Date.now() - started;
        if (req.signal?.aborted) throw e; // the caller cancelled: stop everything
        if (e instanceof AIValidationError) {
          await fail(latencyMs, `Invalid output (attempt ${attempt + 1}): ${e.message}`);
          if (attempt < MAX_VALIDATION_RETRIES) {
            req.onProgress?.("Refining the response...");
            messages = [...req.messages, ...correctionMessages(e.raw, e.message)];
            continue;
          }
        } else {
          const err = e instanceof ProviderError ? e : classifyError(t.target.providerId, e);
          await fail(latencyMs, `${err.kind}: ${err.message}`);
        }
        break; // next provider in the chain
      }
    }
    if (i < chain.length - 1) req.onProgress?.("Trying the next provider...");
  }

  return {
    source: "template",
    data: req.template(),
    notice: {
      code: "ALL_FAILED",
      message:
        "The AI provider could not produce a valid result. Showing the built-in template instead; you can retry or edit it.",
    },
  };
}
