import "server-only";
import { prisma } from "@/lib/db/prisma";
import { decryptJson } from "@/lib/crypto/encryption";
import { isTestMode } from "@/lib/test-mode";
import { AIConfigError } from "./errors";
import type { AICapability } from "@prisma/client";
import type { CapabilityId, Credentials, ProviderId, ProviderTarget } from "./types";

/** A fully resolved provider + model, ready to call. Never leaves the server. */
export interface ResolvedTarget {
  target: ProviderTarget;
  model: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs: number;
  monthlyCapUsd?: number;
  monthlyTokenCap?: number;
  source: "db" | "env" | "mock";
}

const DEFAULT_TIMEOUT_MS = 60_000;

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

/** The value of `AI_DEFAULT_PROVIDER` that means "no AI provider": test mode only. */
export const AI_SWITCHED_OFF = "none";

/**
 * `AI_DEFAULT_PROVIDER=none` makes every capability use its built-in template, so a test gets the real template path
 * without faking NODE_ENV. It is a TEST-ONLY switch, like `APP_FIXED_TODAY`: outside test mode (Vitest, or `APP_E2E=1`;
 * never in production) it is REFUSED with an `AIConfigError` on the first AI use (not ignored, not turned into a
 * template), and `strayAiSwitch()` lets the app show a red banner. Returns true when the switch is on and allowed.
 */
export function aiSwitchedOff(): boolean {
  if (env("AI_DEFAULT_PROVIDER")?.toLowerCase() !== AI_SWITCHED_OFF) return false;
  if (!isTestMode())
    throw new AIConfigError(
      "AI_DEFAULT_PROVIDER=none is a test-only switch (it turns the AI off) and is refused outside test mode. Remove it from the environment, or set a real provider (for example AI_DEFAULT_PROVIDER=ANTHROPIC with its key and model)."
    );
  return true;
}

/** The switch's value when it is set outside test mode (the warning banner), else null. */
export function strayAiSwitch(): string | null {
  const v = env("AI_DEFAULT_PROVIDER");
  return v?.toLowerCase() === AI_SWITCHED_OFF && !isTestMode() ? v : null;
}

/** Providers configured purely through environment variables (self-hosting bootstrap). */
export function envTargets(): ResolvedTarget[] {
  const out: ResolvedTarget[] = [];
  const add = (
    providerId: ProviderId,
    model: string | undefined,
    target: Omit<ProviderTarget, "providerId">
  ) => {
    // A provider is usable from env only if it has a model: we never invent one.
    if (model) {
      out.push({
        target: { providerId, ...target },
        model,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        source: "env",
      });
    }
  };
  if (env("ANTHROPIC_API_KEY")) {
    add("ANTHROPIC", env("ANTHROPIC_MODEL"), { credentials: { apiKey: env("ANTHROPIC_API_KEY") } });
  }
  if (env("OPENAI_API_KEY")) {
    add("OPENAI", env("OPENAI_MODEL"), { credentials: { apiKey: env("OPENAI_API_KEY") } });
  }
  if (env("GEMINI_API_KEY")) {
    add("GEMINI", env("GEMINI_MODEL"), { credentials: { apiKey: env("GEMINI_API_KEY") } });
  }
  if (
    env("AZURE_OPENAI_ENDPOINT") &&
    env("AZURE_OPENAI_API_KEY") &&
    env("AZURE_OPENAI_DEPLOYMENT")
  ) {
    add("AZURE_OPENAI", env("AZURE_OPENAI_DEPLOYMENT"), {
      credentials: { apiKey: env("AZURE_OPENAI_API_KEY") },
      endpoint: env("AZURE_OPENAI_ENDPOINT"),
      deployment: env("AZURE_OPENAI_DEPLOYMENT"),
      apiVersion: env("AZURE_OPENAI_API_VERSION"),
    });
  }
  if (env("AWS_REGION") && env("BEDROCK_MODEL")) {
    add("BEDROCK", env("BEDROCK_MODEL"), {
      region: env("AWS_REGION"),
      credentials: {
        accessKeyId: env("AWS_ACCESS_KEY_ID"),
        secretAccessKey: env("AWS_SECRET_ACCESS_KEY"),
      },
    });
  }
  if (env("OPENROUTER_API_KEY")) {
    add("OPENROUTER", env("OPENROUTER_MODEL"), {
      credentials: { apiKey: env("OPENROUTER_API_KEY") },
    });
  }
  if (env("OLLAMA_BASE_URL")) {
    add("OLLAMA", env("OLLAMA_MODEL"), { credentials: {}, baseUrl: env("OLLAMA_BASE_URL") });
  }
  // AI_DEFAULT_PROVIDER moves that provider to the front of the env list.
  const preferred = env("AI_DEFAULT_PROVIDER")?.toUpperCase();
  out.sort(
    (a, b) => Number(b.target.providerId === preferred) - Number(a.target.providerId === preferred)
  );
  return out;
}

type ConfigRow = Awaited<ReturnType<typeof prisma.aIProviderConfig.findMany>>[number];

export function rowToTarget(row: ConfigRow, modelOverride?: string | null): ResolvedTarget | null {
  const model = modelOverride || row.defaultModel;
  if (!model && row.providerId !== "MOCK") return null;
  let credentials: Credentials = {};
  if (row.encryptedCredentials) credentials = decryptJson<Credentials>(row.encryptedCredentials);
  return {
    target: {
      providerId: row.providerId,
      credentials,
      baseUrl: row.baseUrl,
      endpoint: row.endpoint,
      region: row.region,
      deployment: row.deployment,
      apiVersion: row.apiVersion,
      timeoutMs: row.timeoutMs,
    },
    model: model ?? "mock-default",
    temperature: row.temperature != null ? Number(row.temperature) : undefined,
    maxTokens: row.maxTokens ?? undefined,
    timeoutMs: row.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    monthlyCapUsd: row.monthlyCapUsd != null ? Number(row.monthlyCapUsd) : undefined,
    monthlyTokenCap: row.monthlyTokenCap ?? undefined,
    source: "db",
  };
}

export interface ChainOptions {
  organizationId: string;
  capability: CapabilityId;
  /** Per-generation override ("Regenerate with..."); only honoured if the org allows it. */
  override?: { providerId: ProviderId; model?: string } | null;
  allowOverride?: boolean;
}

/**
 * Ordered list of targets to try for a capability.
 *
 * Priority: org settings in the database -> env vars -> Mock (non-production only).
 *   1. Per-capability routing rows (fallbackOrder 0 = primary, 1.. = fallbacks)
 *   2. otherwise: the org default provider, then providers in `chainOrder`
 *   3. otherwise: env-configured providers
 *   4. otherwise: MOCK, but never in production
 * An empty result means "no provider": callers fall back to built-in templates.
 */
export async function resolveChain(opts: ChainOptions): Promise<ResolvedTarget[]> {
  // The test-only "no AI" switch: no provider at all, so every capability answers with its built-in template.
  if (aiSwitchedOff()) return [];
  const rows = await prisma.aIProviderConfig.findMany({
    where: { organizationId: opts.organizationId, enabled: true },
  });
  const byProvider = new Map(rows.map((r) => [r.providerId, r]));
  const chain: ResolvedTarget[] = [];
  const push = (t: ResolvedTarget | null) => {
    if (
      t &&
      !chain.some((c) => c.target.providerId === t.target.providerId && c.model === t.model)
    ) {
      chain.push(t);
    }
  };

  if (opts.override && opts.allowOverride) {
    const row = byProvider.get(opts.override.providerId);
    if (row) push(rowToTarget(row, opts.override.model));
  }

  const routing = await prisma.aICapabilityRouting.findMany({
    where: { organizationId: opts.organizationId, capability: opts.capability as AICapability },
    orderBy: { fallbackOrder: "asc" },
  });
  for (const r of routing) {
    const row = byProvider.get(r.providerId);
    if (row) push(rowToTarget(row, r.modelId));
  }

  const defaults = rows
    .filter((r) => r.isOrgDefault)
    .concat(
      rows
        .filter((r) => !r.isOrgDefault && r.chainOrder != null)
        .sort((a, b) => (a.chainOrder ?? 0) - (b.chainOrder ?? 0))
    );
  for (const r of defaults) push(rowToTarget(r));

  if (chain.length === 0) {
    for (const t of envTargets()) push(t);
  }
  if (chain.length === 0 && process.env.NODE_ENV !== "production") {
    chain.push({
      target: { providerId: "MOCK", credentials: {} },
      model: "mock-default",
      timeoutMs: DEFAULT_TIMEOUT_MS,
      source: "mock",
    });
  }
  return chain;
}

/** True when the app would currently have a real (non-mock) provider for this org. */
export async function hasRealProvider(organizationId: string): Promise<boolean> {
  const chain = await resolveChain({ organizationId, capability: "GENERATE_WBS" });
  return chain.some((c) => c.target.providerId !== "MOCK");
}
