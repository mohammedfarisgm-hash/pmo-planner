"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  acceptSuggestedApproversAction,
  approveBaselineAction,
  chooseApproverAction,
  refreshReadinessAction,
} from "@/app/(app)/projects/tracking-actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { BlockerList, WarningList } from "@/components/tracking/blocker-list";
import { StatusBadge, fmtDay } from "@/components/tracking/format";
import { MIN_REASON_LENGTH, type Blocker } from "@/lib/baseline/readiness";
import type { ReadinessView } from "@/lib/progress/view-types";

const select = "border-input bg-background h-9 rounded-md border px-2 text-sm";

/**
 * Step 7, "Milestones and Gates": who approves each gate, the milestones, and the Approve & Baseline
 * panel. The panel lists everything that still has to be fixed (RACI, gate approvers, plan, schedule).
 * Only a missed finish date can be accepted, with a written reason that is saved in the baseline.
 */
export function MilestonesGates({
  projectId,
  initial,
  canEdit,
  active,
  flushAll,
}: {
  projectId: string;
  initial: ReadinessView;
  canEdit: boolean;
  /** True while this tab is showing: the check is repeated, after pending edits in other tabs are saved. */
  active: boolean;
  flushAll: () => Promise<void>;
}) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<Blocker[] | null>(null);
  const flush = useRef(flushAll);
  useEffect(() => {
    flush.current = flushAll;
  });

  useEffect(() => {
    if (!active) return;
    let live = true;
    (async () => {
      try {
        await flush.current();
      } catch {
        return; // the other tab shows its own error
      }
      const r = await refreshReadinessAction(projectId);
      if (live && r.ok && r.data) setView(r.data);
    })();
    return () => {
      live = false;
    };
  }, [active, projectId]);

  const apply = (r: { ok: boolean; error?: string; data?: ReadinessView }) => {
    if (!r.ok || !r.data) setError(r.error ?? "That did not work.");
    else {
      setView(r.data);
      setError(null);
    }
  };
  const choose = async (gateId: string, stakeholderId: string) => {
    setBusy(true);
    apply(await chooseApproverAction(projectId, gateId, stakeholderId || null));
    setBusy(false);
  };
  const acceptSuggestions = async () => {
    setBusy(true);
    apply(await acceptSuggestedApproversAction(projectId));
    setBusy(false);
  };
  const approve = async () => {
    setBusy(true);
    setError(null);
    setRefused(null);
    setConfirming(false);
    const r = await approveBaselineAction(
      projectId,
      view.needsAcknowledgement ? reason : undefined
    );
    setBusy(false);
    if (!r.ok) {
      setError(r.error ?? "The baseline could not be set.");
      if (r.readiness) setRefused(r.readiness.blockers);
      const fresh = await refreshReadinessAction(projectId);
      if (fresh.ok && fresh.data) setView(fresh.data);
      return;
    }
    router.push(`/projects/${projectId}`);
  };

  const missingSuggestions = view.gates.filter(
    (g) => !g.approverStakeholderId && g.suggestedApproverId
  );
  const reasonOk = reason.trim().length >= MIN_REASON_LENGTH;
  const canClick =
    view.canBaseline &&
    canEdit &&
    view.blockers.length === 0 &&
    (!view.needsAcknowledgement || reasonOk);

  return (
    <div className="space-y-6">
      <section aria-labelledby="gates-h" className="space-y-2">
        <h3 id="gates-h" className="text-sm font-semibold">
          Approval gates
        </h3>
        <p className="text-muted-foreground text-sm">
          Every gate needs someone who signs it off. A suggestion is not saved until you accept it.
        </p>
        {view.gates.length === 0 ? (
          <p className="text-muted-foreground text-sm">The plan has no approval gates.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm" data-testid="gates-table">
              <caption className="sr-only">Approval gates and their approvers</caption>
              <thead className="bg-muted text-left">
                <tr>
                  <th scope="col" className="p-2">
                    Gate
                  </th>
                  <th scope="col" className="p-2">
                    Date
                  </th>
                  <th scope="col" className="p-2">
                    Approver
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.gates.map((g) => (
                  <tr
                    key={g.id}
                    className="border-t"
                    data-testid="gate-row"
                    data-approver={g.approverStakeholderId ?? ""}
                  >
                    <th scope="row" className="p-2 text-left font-normal">
                      <span className="text-muted-foreground mr-1 tabular-nums">{g.code}</span>
                      {g.name}
                    </th>
                    <td className="p-2 whitespace-nowrap">{fmtDay(g.date)}</td>
                    <td className="p-2">
                      <select
                        className={select}
                        aria-label={`Approver for ${g.code} ${g.name}`}
                        disabled={!canEdit || busy}
                        value={g.approverStakeholderId ?? ""}
                        onChange={(e) => void choose(g.id, e.target.value)}
                      >
                        <option value="">
                          {g.suggestedApproverName
                            ? `Not chosen (suggested: ${g.suggestedApproverName})`
                            : "Not chosen"}
                        </option>
                        {view.stakeholders.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canEdit && missingSuggestions.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void acceptSuggestions()}
          >
            Use the suggested approvers ({missingSuggestions.length})
          </Button>
        )}
      </section>

      <section aria-labelledby="ms-h" className="space-y-2">
        <h3 id="ms-h" className="text-sm font-semibold">
          Milestones
        </h3>
        {view.milestones.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            The plan has no milestones besides its gates.
          </p>
        ) : (
          <ul className="divide-y rounded-md border text-sm" data-testid="milestone-list">
            {view.milestones.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 p-2">
                <span>
                  <span className="text-muted-foreground mr-1 tabular-nums">{m.code}</span>
                  {m.name}
                </span>
                <span className="flex items-center gap-3">
                  <span className="whitespace-nowrap">{fmtDay(m.date)}</span>
                  <StatusBadge status={m.status} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="approve-h"
        className="space-y-3 rounded-md border p-4"
        data-testid="approve-panel"
      >
        <h3 id="approve-h" className="text-lg font-semibold">
          Approve &amp; Baseline
        </h3>
        {view.baselined ? (
          <p className="text-sm">
            This project already has a baseline.{" "}
            <Link href={`/projects/${projectId}`} className="underline">
              Go to the project
            </Link>
          </p>
        ) : (
          <>
            <p className="text-muted-foreground text-sm">
              Approving locks baseline version 1 (dates, links, RACI and risks as they are now) and
              moves the project into tracking. The wizard is closed after that; later changes go
              through re-planning, and a new baseline needs a written reason.
            </p>
            {view.blockers.length > 0 ? (
              <div className="space-y-2" role="alert">
                <p className="text-sm font-medium">
                  {view.blockers.length} thing{view.blockers.length === 1 ? "" : "s"} to fix before
                  you can baseline:
                </p>
                <BlockerList projectId={projectId} blockers={view.blockers} wizard />
              </div>
            ) : (
              <p role="status" className="text-sm text-emerald-800 dark:text-emerald-300">
                Nothing is blocking the baseline.
              </p>
            )}
            {view.warnings.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">
                  Worth a look (these do not stop the baseline):
                </p>
                <WarningList projectId={projectId} warnings={view.warnings} wizard />
              </div>
            )}
            {view.missedFinish && view.blockers.length === 0 && (
              <div
                className="space-y-2 rounded border border-amber-300 p-3"
                data-testid="acknowledgement"
              >
                <p className="text-sm">
                  <strong>The finish date is missed.</strong> {view.missedFinish.message} You can
                  baseline anyway, but you must say why. The reason is saved in the baseline and in
                  the audit log.
                </p>
                <label className="block space-y-1 text-sm">
                  <span className="block font-medium">Why is this acceptable?</span>
                  <Textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={3}
                    maxLength={2000}
                    aria-describedby="ack-help"
                  />
                </label>
                <p id="ack-help" className="text-muted-foreground text-xs">
                  At least {MIN_REASON_LENGTH} characters.
                </p>
              </div>
            )}
            {error && (
              <div role="alert" className="space-y-2 text-sm">
                <p className="text-destructive">{error}</p>
                {refused && <BlockerList projectId={projectId} blockers={refused} wizard />}
              </div>
            )}
            {!view.canBaseline && (
              <p className="text-muted-foreground text-sm">
                You do not have permission to set a baseline on this project.
              </p>
            )}
            {confirming ? (
              <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
                This locks baseline version 1 and closes the wizard. Continue?
                <Button type="button" onClick={() => void approve()} disabled={busy}>
                  Yes, set the baseline
                </Button>
                <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                disabled={!canClick || busy}
                onClick={() => setConfirming(true)}
                data-testid="approve-button"
              >
                Approve &amp; Baseline
              </Button>
            )}
          </>
        )}
      </section>
    </div>
  );
}
