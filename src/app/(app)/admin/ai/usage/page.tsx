import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { AI_PROVIDER_LABELS, labelOf } from "@/lib/labels";
import { getUsageReport, type UsageRow } from "@/server/ai-admin";

function Table({ title, rows }: { title: string; rows: UsageRow[] }) {
  return (
    <div className="space-y-2">
      <h2 className="text-lg font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No AI calls this month.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left">
              <th className="py-2">Name</th>
              <th>Calls</th>
              <th>Failed</th>
              <th>Tokens in</th>
              <th>Tokens out</th>
              <th>Cost (USD)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t">
                <td className="py-2">{r.label}</td>
                <td>{r.calls}</td>
                <td>{r.failures}</td>
                <td>{r.tokensIn.toLocaleString()}</td>
                <td>{r.tokensOut.toLocaleString()}</td>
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
  return (
    <section className="space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">AI usage and costs ({report.month})</h1>
        <Link href="/admin/ai" className="text-sm underline">
          Back to providers
        </Link>
      </div>
      <p className="text-muted-foreground text-sm">
        {report.totalCalls} calls this month, {report.fallbackCalls} served by a fallback provider.
        Cost is shown only for models with a price entered under AI providers.
      </p>
      <Table title="By provider" rows={report.byProvider} />
      <Table title="By model" rows={report.byModel} />
      <Table title="By user" rows={report.byUser} />
      {report.caps.some((c) => c.monthlyCapUsd != null || c.monthlyTokenCap != null) && (
        <div className="space-y-2">
          <h2 className="text-lg font-medium">Monthly caps</h2>
          <ul className="text-sm">
            {report.caps
              .filter((c) => c.monthlyCapUsd != null || c.monthlyTokenCap != null)
              .map((c) => (
                <li key={c.providerId}>
                  {labelOf(AI_PROVIDER_LABELS, c.providerId)}:{" "}
                  {c.monthlyCapUsd != null ? `$${c.monthlyCapUsd}` : "no cost cap"},{" "}
                  {c.monthlyTokenCap != null
                    ? `${c.monthlyTokenCap.toLocaleString()} tokens`
                    : "no token cap"}
                </li>
              ))}
          </ul>
        </div>
      )}
    </section>
  );
}
