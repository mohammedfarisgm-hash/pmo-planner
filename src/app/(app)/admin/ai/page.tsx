import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { listPricing, listProviderConfigs, listRouting } from "@/server/ai-admin";
import { CAPABILITIES } from "@/lib/ai/types";
import { AI_PROVIDER_LABELS, labelOf } from "@/lib/labels";
import { ProviderCard } from "./provider-card";
import { ChainForm, PricingForm, PricingRow, RoutingForm } from "./settings-forms";

const CAPABILITY_LABELS: Record<string, string> = {
  CLARIFYING_QUESTIONS: "Clarifying questions",
  GENERATE_WBS: "WBS generation",
  SUGGEST_STAKEHOLDERS: "Stakeholders",
  GENERATE_RACI: "RACI",
  GENERATE_RISKS: "Risks",
  GENERATE_COMM_PLAN: "Communication plan",
  ESTIMATE_FEASIBILITY: "Feasibility",
  REGENERATE_SECTION: "Regenerate section",
  STATUS_SUMMARY: "Status summary",
  TAILOR_TEMPLATE: "Adapt a template to a project",
};

export default async function AIProvidersPage() {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "org:manage_ai")) notFound();
  const [views, routing, pricing, org] = await Promise.all([
    listProviderConfigs(actor),
    listRouting(actor),
    listPricing(actor),
    prisma.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { aiAllowPmOverride: true },
    }),
  ]);
  const usable = views.filter((v) => v.configured);
  const options = usable.map((v) => ({ id: v.providerId, label: v.providerId.replace("_", " ") }));
  const def = views.find((v) => v.isOrgDefault)?.providerId;
  const fallbacks = views
    .filter((v) => v.chainOrder != null)
    .sort((a, b) => (a.chainOrder ?? 0) - (b.chainOrder ?? 0))
    .map((v) => v.providerId);
  const anyEnabled = views.some((v) => v.enabled);

  return (
    <section className="space-y-10">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">AI providers and models</h1>
        <Link href="/admin/ai/usage" className="text-sm underline">
          Usage and costs
        </Link>
      </div>

      {!anyEnabled && (
        <p
          role="note"
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          No AI provider is enabled for your organization. The wizard still works using built-in
          templates. Enable a provider below to get AI-generated plans.
        </p>
      )}

      <div className="space-y-3">
        <h2 className="text-lg font-medium">Providers</h2>
        {views.map((v) => (
          <ProviderCard key={v.providerId} view={v} />
        ))}
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-medium">Default provider and fallback chain</h2>
        <ChainForm
          options={options}
          defaultProvider={def}
          fallbacks={fallbacks}
          allowPmOverride={org.aiAllowPmOverride}
        />
      </div>

      <div className="space-y-1">
        <h2 className="text-lg font-medium">Per-capability routing (optional)</h2>
        <p className="text-muted-foreground text-sm">
          Use a different provider/model for a specific capability. Up to three targets are tried in
          order; leave the first on &quot;Use org default&quot; to follow the chain above.
        </p>
        {CAPABILITIES.map((c) => (
          <RoutingForm
            key={c}
            capability={c}
            label={CAPABILITY_LABELS[c]}
            options={options}
            current={routing
              .filter((r) => r.capability === c)
              .map((r) => ({ providerId: r.providerId, modelId: r.modelId }))}
          />
        ))}
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-medium">Model pricing</h2>
        <p className="text-muted-foreground text-sm">
          Enter your price per million tokens so cost tracking works. Without a price, calls are
          logged with tokens but no cost.
        </p>
        <PricingForm
          options={
            options.length
              ? options
              : views.map((v) => ({
                  id: v.providerId,
                  label: labelOf(AI_PROVIDER_LABELS, v.providerId),
                }))
          }
        />
        {pricing.length > 0 && (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2">Model</th>
                <th>Input / 1M</th>
                <th>Output / 1M</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pricing.map((p) => (
                <PricingRow
                  key={p.id}
                  id={p.id}
                  label={`${labelOf(AI_PROVIDER_LABELS, p.providerId)} / ${p.modelId}`}
                  input={p.inputCostPerM}
                  output={p.outputCostPerM}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
