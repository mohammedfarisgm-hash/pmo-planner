import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { localeOfTag } from "@/i18n/config";
import { labeller } from "@/lib/exports/lang";
import { screenText } from "@/lib/screen-text";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { loadChangeControl } from "@/server/change-control";
import { ChangeRequestCard } from "@/components/change/change-request-card";
import { ChangeRequestForm } from "@/components/change/change-request-form";
import { SponsorWarning } from "@/components/change/sponsor-warning";

export default async function ChangesPage({ params }: { params: Promise<{ projectId: string }> }) {
  const [{ projectId }, actor] = await Promise.all([params, requireActor()]);
  const view = await loadChangeControl(actor, projectId).catch((e) => {
    if (e instanceof ForbiddenError) notFound();
    throw e;
  });
  const pending = view.requests.filter((r) => r.status === "PENDING");
  const decided = view.requests.filter((r) => r.status !== "PENDING");
  const nextVersion = (view.baselineVersion ?? 0) + 1;
  const t = await getTranslations("changes");
  const tc = await getTranslations("wizard.common");
  const self = view.allowSelfApproval;
  const L = labeller(localeOfTag(await getLocale()));
  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="text-muted-foreground max-w-3xl text-sm">
          {t("intro")}{" "}
          {view.sponsorNames.length > 0
            ? t(self ? "approverSponsorSelf" : "approverSponsor", {
                names: view.sponsorNames.join(tc("listSeparator")),
              })
            : t(self ? "approverAdminSelf" : "approverAdmin")}{" "}
          {t("newVersion")}
        </p>
      </header>

      {view.sponsorWarning && (
        <SponsorWarning projectId={view.projectId} warning={view.sponsorWarning} />
      )}

      {view.canRaise ? (
        <ChangeRequestForm view={{ ...view.form, projectId: view.projectId }} />
      ) : (
        view.raiseBlockedReason && (
          <p className="bg-muted rounded-md border p-3 text-sm" data-testid="raise-blocked">
            {screenText(view.raiseBlockedReason, L)}
          </p>
        )
      )}

      <section aria-labelledby="pending-h" className="space-y-2">
        <h2 id="pending-h" className="text-lg font-semibold">
          {t("waiting", { n: pending.length })}
        </h2>
        {pending.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noneWaiting")}</p>
        ) : (
          <ul className="space-y-4" data-testid="pending-requests">
            {pending.map((r) => (
              <ChangeRequestCard
                key={r.id}
                projectId={view.projectId}
                request={r}
                nextVersion={nextVersion}
              />
            ))}
          </ul>
        )}
      </section>

      {decided.length > 0 && (
        <section aria-labelledby="decided-h" className="space-y-2">
          <h2 id="decided-h" className="text-lg font-semibold">
            {t("decided", { n: decided.length })}
          </h2>
          <ul className="space-y-4" data-testid="decided-requests">
            {decided.map((r) => (
              <ChangeRequestCard
                key={r.id}
                projectId={view.projectId}
                request={r}
                nextVersion={nextVersion}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
