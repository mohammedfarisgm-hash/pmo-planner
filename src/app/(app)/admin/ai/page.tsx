import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { listPricing, listProviderConfigs, listRouting } from "@/server/ai-admin";
import { CAPABILITIES } from "@/lib/ai/types";
import { AI_PROVIDER_LABELS, labelOf } from "@/lib/labels";
import { ProviderCard } from "./provider-card";
import { ChainForm, PricingForm, PricingRow, RoutingForm } from "./settings-forms";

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
  const t = await getTranslations("admin.ai");

  return (
    <section className="space-y-10">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <Link href="/admin/ai/usage" className="text-sm underline">
          {t("usageLink")}
        </Link>
      </div>

      {!anyEnabled && (
        <p
          role="note"
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          {t("noneEnabled")}
        </p>
      )}

      <div className="space-y-3">
        <h2 className="text-lg font-medium">{t("providers")}</h2>
        {views.map((v) => (
          <ProviderCard key={v.providerId} view={v} />
        ))}
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-medium">{t("chainTitle")}</h2>
        <ChainForm
          options={options}
          defaultProvider={def}
          fallbacks={fallbacks}
          allowPmOverride={org.aiAllowPmOverride}
        />
      </div>

      <div className="space-y-1">
        <h2 className="text-lg font-medium">{t("routingTitle")}</h2>
        <p className="text-muted-foreground text-sm">{t("routingIntro")}</p>
        {CAPABILITIES.map((c) => (
          <RoutingForm
            key={c}
            capability={c}
            label={t(`capabilities.${c}`)}
            options={options}
            current={routing
              .filter((r) => r.capability === c)
              .map((r) => ({ providerId: r.providerId, modelId: r.modelId }))}
          />
        ))}
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-medium">{t("pricingTitle")}</h2>
        <p className="text-muted-foreground text-sm">{t("pricingIntro")}</p>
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
              <tr className="text-start">
                <th className="py-2">{t("model")}</th>
                <th>{t("inputPerM")}</th>
                <th>{t("outputPerM")}</th>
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
