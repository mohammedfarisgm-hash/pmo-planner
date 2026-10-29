import { notFound } from "next/navigation";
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
  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold">Change control</h2>
        <p className="text-muted-foreground max-w-3xl text-sm">
          Once a project is baselined its scope is frozen. To add or remove activities, or to change
          how they depend on each other, raise a change request. It shows the effect on the finish
          date and the critical path.{" "}
          {view.sponsorNames.length > 0
            ? `${view.sponsorNames.join(", ")} (the project sponsor) or an Org Admin approves it`
            : "An Org Admin approves it (no stakeholder named Project Sponsor is linked to a user)"}
          ; whoever raised a request cannot approve it
          {view.allowSelfApproval
            ? ", unless they write a justification (your organization allows this)"
            : ""}
          . Approval creates a new baseline version; the earlier ones are never changed.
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
            {view.raiseBlockedReason}
          </p>
        )
      )}

      <section aria-labelledby="pending-h" className="space-y-2">
        <h2 id="pending-h" className="text-lg font-semibold">
          Waiting for a decision ({pending.length})
        </h2>
        {pending.length === 0 ? (
          <p className="text-muted-foreground text-sm">No change requests are waiting.</p>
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
            Decided ({decided.length})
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
