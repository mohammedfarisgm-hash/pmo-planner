"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { isConfirmed } from "@/lib/confirm";
import { answerForReader, forReader } from "@/server/reader-language";
import { ForbiddenError } from "@/lib/auth/permissions";
import {
  listProviderModels,
  removePricing,
  removeProviderConfig,
  saveChain,
  saveRouting,
  savePricing,
  saveProviderConfig,
  testProviderConnection,
} from "@/server/ai-admin";
import { CAPABILITIES, PROVIDER_IDS, type ProviderId } from "@/lib/ai/types";

export interface AIActionState {
  ok?: boolean;
  message?: string;
}

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
const num = (fd: FormData, k: string) => {
  const v = str(fd, k).trim();
  return v === "" ? null : Number(v);
};
const provider = (fd: FormData): ProviderId => {
  const p = str(fd, "providerId") as ProviderId;
  if (!PROVIDER_IDS.includes(p)) throw new Error("Unknown provider");
  return p;
};

function plainFailure(e: unknown): AIActionState {
  if (e instanceof ForbiddenError)
    return { ok: false, message: "You do not have permission to do that." };
  // A value the form's rules refuse: the field and the first thing that is wrong with it. (A validation error's own
  // message is the whole list of issues as JSON, which is what an admin used to be shown.)
  if (e instanceof Error && e.name === "ZodError") {
    const issue = (e as unknown as { issues: { path: PropertyKey[]; message: string }[] })
      .issues[0];
    if (!issue) return { ok: false, message: "Invalid input" };
    const field = issue.path.map(String).join(".");
    return { ok: false, message: field ? `${field}: ${issue.message}` : issue.message };
  }
  // Service errors here are admin-facing and contain no secrets.
  return {
    ok: false,
    message: e instanceof Error ? e.message.slice(0, 300) : "Something went wrong",
  };
}

/** An answer of these actions, said in the reader's language (see `reader-language.ts`). */
const say = (state: AIActionState) => answerForReader(state);
const fail = (e: unknown) => say(plainFailure(e));

export async function saveProviderAction(_p: AIActionState, fd: FormData): Promise<AIActionState> {
  try {
    const actor = await requireActor();
    await saveProviderConfig(actor, {
      providerId: provider(fd),
      enabled: fd.get("enabled") === "on",
      apiKey: str(fd, "apiKey"),
      accessKeyId: str(fd, "accessKeyId"),
      secretAccessKey: str(fd, "secretAccessKey"),
      baseUrl: str(fd, "baseUrl"),
      endpoint: str(fd, "endpoint"),
      region: str(fd, "region"),
      deployment: str(fd, "deployment"),
      apiVersion: str(fd, "apiVersion"),
      defaultModel: str(fd, "defaultModel"),
      temperature: num(fd, "temperature"),
      maxTokens: num(fd, "maxTokens"),
      timeoutMs: num(fd, "timeoutMs"),
      monthlyCapUsd: num(fd, "monthlyCapUsd"),
      monthlyTokenCap: num(fd, "monthlyTokenCap"),
    });
    revalidatePath("/admin/ai");
    return say({ ok: true, message: "Saved." });
  } catch (e) {
    return fail(e);
  }
}

export async function testConnectionAction(
  _p: AIActionState,
  fd: FormData
): Promise<AIActionState> {
  try {
    const actor = await requireActor();
    const r = await testProviderConnection(actor, provider(fd));
    return say(
      r.ok
        ? { ok: true, message: `Connected (${r.latencyMs} ms).` }
        : { ok: false, message: r.error ?? "Connection failed." }
    );
  } catch (e) {
    return fail(e);
  }
}

/** Returns model ids for the dropdown; the client component calls this on demand. */
export async function loadModelsAction(
  providerId: string
): Promise<{ models: { id: string; name?: string }[]; error: string | null }> {
  try {
    const actor = await requireActor();
    if (!PROVIDER_IDS.includes(providerId as ProviderId))
      return { models: [], error: await forReader("Unknown provider") };
    const r = await listProviderModels(actor, providerId as ProviderId);
    return {
      models: r.models.map((m) => ({ id: m.id, name: m.name })),
      error: r.error === null ? null : await forReader(r.error),
    };
  } catch (e) {
    return { models: [], error: (await fail(e)).message ?? (await forReader("Failed")) };
  }
}

/** Removes a provider's settings and key, only once the page has asked and the person said yes. */
export async function removeProviderAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  if (!isConfirmed(fd)) return; // nothing is removed by a request that skipped the question
  await removeProviderConfig(actor, provider(fd));
  revalidatePath("/admin/ai");
}

export async function saveChainAction(_p: AIActionState, fd: FormData): Promise<AIActionState> {
  try {
    const actor = await requireActor();
    const def = str(fd, "defaultProvider");
    const fallbacks = [str(fd, "fallback1"), str(fd, "fallback2"), str(fd, "fallback3")].filter(
      Boolean
    ) as ProviderId[];
    await saveChain(actor, {
      defaultProvider: def ? (def as ProviderId) : null,
      fallbacks,
      allowPmOverride: fd.get("allowPmOverride") === "on",
    });
    revalidatePath("/admin/ai");
    return say({ ok: true, message: "Provider order saved." });
  } catch (e) {
    return fail(e);
  }
}

export async function saveRoutingAction(_p: AIActionState, fd: FormData): Promise<AIActionState> {
  try {
    const actor = await requireActor();
    const capability = str(fd, "capability");
    if (!(CAPABILITIES as readonly string[]).includes(capability))
      throw new Error("Unknown capability");
    const targets = [1, 2, 3]
      .map((i) => ({
        providerId: str(fd, `provider${i}`) as ProviderId,
        modelId: str(fd, `model${i}`).trim() || null,
      }))
      .filter((t) => t.providerId);
    await saveRouting(actor, { capability: capability as (typeof CAPABILITIES)[number], targets });
    revalidatePath("/admin/ai");
    return say({ ok: true, message: "Routing saved." });
  } catch (e) {
    return fail(e);
  }
}

export async function savePricingAction(_p: AIActionState, fd: FormData): Promise<AIActionState> {
  try {
    const actor = await requireActor();
    await savePricing(actor, {
      providerId: provider(fd),
      modelId: str(fd, "modelId"),
      inputCostPerM: Number(str(fd, "inputCostPerM")),
      outputCostPerM: Number(str(fd, "outputCostPerM")),
    });
    revalidatePath("/admin/ai");
    return say({ ok: true, message: "Pricing saved." });
  } catch (e) {
    return fail(e);
  }
}

export async function removePricingAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await removePricing(actor, str(fd, "id"));
  revalidatePath("/admin/ai");
}
