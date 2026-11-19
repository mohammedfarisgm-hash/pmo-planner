import Link from "next/link";
import { notFound } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { AI_PROVIDER_LABELS, labelOf } from "@/lib/labels";
import { getUsageReport, type UsageRow } from "@/server/ai-admin";
import { forReader } from "@/server/reader-language";

function Table({ title, rows }: { title: string; rows: UsageRow[] }) {
  const t = useTranslations("admin.ai");
  const tag = useLocale();
  return (
    <div className="space-y-2">
      <h2 className="text-lg font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("noCalls")}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-start">
              <th className="py-2">{t("name")}</th>
              <th>{t("calls")}</th>
              <th>{t("failed")}</th>
              <th>{t("tokensIn")}</th>
              <th>{t("tokensOut")}</th>
              <th>{t("cost")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t">
                <td className="py-2">{r.label}</td>
                <td>{r.calls}</td>
                <td>{r.failures}</td>
                <td>{r.tokensIn.toLocaleString(tag)}</td>
                <td>{r.tokensOut.toLocaleString(tag)}</td>
                <td>{r.costUsd.toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default async function AIUsagePage() {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "org:view_ai_usage")) notFound();
  const report = await getUsageReport(actor);
  // A row that is not a person of the organization is named by the service ("System", "Unknown user").
  const byUser = await Promise.all(
    report.byUser.map(async (r) => ({ ...r, label: await forReader(r.label) }))
  );
  const t = await getTranslations("admin.ai");
  const tc = await getTranslations("wizard.common");
  const tag = await getLocale();
  return (
    <section className="space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t("usageTitle", { month: report.month })}</h1>
        <Link href="/admin/ai" className="text-sm underline">
          {t("backToProviders")}
        </Link>
      </div>
      <p className="text-muted-foreground text-sm">
        {t("usageSummary", { calls: report.totalCalls, fallback: report.fallbackCalls })}
      </p>
      <Table title={t("byProvider")} rows={report.byProvider} />
      <Table title={t("byModel")} rows={report.byModel} />
      <Table title={t("byUser")} rows={byUser} />
      {report.caps.some((c) => c.monthlyCapUsd != null || c.monthlyTokenCap != null) && (
        <div className="space-y-2">
          <h2 className="text-lg font-medium">{t("caps")}</h2>
          <ul className="text-sm">
            {report.caps
              .filter((c) => c.monthlyCapUsd != null || c.monthlyTokenCap != null)
              .map((c) => (
                <li key={c.providerId}>
                  {labelOf(AI_PROVIDER_LABELS, c.providerId)}:{" "}
                  {c.monthlyCapUsd != null ? `$${c.monthlyCapUsd}` : t("noCostCap")}
                  {tc("listSeparator")}
                  {c.monthlyTokenCap != null
                    ? t("tokenCap", { n: c.monthlyTokenCap.toLocaleString(tag) })
                    : t("noTokenCap")}
                </li>
              ))}
          </ul>
        </div>
      )}
    </section>
  );
}
