"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { compareBaselinesAction, rebaselineAction } from "@/app/(app)/projects/tracking-actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MIN_REASON_LENGTH, type Blocker } from "@/lib/baseline/readiness";
import type { BaselineDelta } from "@/lib/baseline/snapshot";
import type { BaselineInfo, ReadinessView } from "@/lib/progress/view-types";
import { targetText } from "@/lib/progress/feasibility-text";
import { BlockerList } from "./blocker-list";
import { fmtDateTime, fmtDay } from "./format";

const select = "border-input bg-background h-9 rounded-md border px-2 text-sm";

/**
 * Baseline history: every version with its reason, what changed between two versions, and the re-baseline
 * form. A re-baseline always creates a NEW version; the earlier ones are never edited.
 */
export function BaselineHistory({
  projectId,
  baselines,
  readiness,
  canBaseline,
}: {
  projectId: string;
  baselines: BaselineInfo[];
  readiness: ReadinessView | null;
  canBaseline: boolean;
}) {
  const router = useRouter();
  const [from, setFrom] = useState(baselines[1]?.version ?? baselines[0]?.version ?? 1);
  const [to, setTo] = useState(baselines[0]?.version ?? 1);
  const [delta, setDelta] = useState<BaselineDelta[] | null>(null);
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<Blocker[] | null>(null);
  const [confirming, setConfirming] = useState(false);

  const compare = async () => {
    setError(null);
    const r = await compareBaselinesAction(projectId, from, to);
    if (!r.ok || !r.data) setError(r.error ?? "Could not compare those versions.");
    else setDelta(r.data);
  };

  const blockers = readiness?.blockers ?? [];
  const needsAck = !!readiness?.missedFinish && blockers.length === 0;
  const reasonOk = reason.trim().length >= MIN_REASON_LENGTH;
  const ackOk = !needsAck || ack.trim().length >= MIN_REASON_LENGTH;

  const submit = async () => {
    setBusy(true);
    setError(null);
    setRefused(null);
    setConfirming(false);
    const r = await rebaselineAction(projectId, reason, needsAck ? ack : undefined);
    setBusy(false);
    if (!r.ok) {
      setError(r.error ?? "The new baseline could not be set.");
      if (r.readiness) setRefused(r.readiness.blockers);
      return;
    }
    setReason("");
    setAck("");
    router.refresh();
  };

  if (baselines.length === 0)
    return <p className="text-muted-foreground text-sm">This project has no baseline yet.</p>;

  return (
    <div className="space-y-8">
      <section aria-labelledby="versions-h" className="space-y-2">
        <h2 id="versions-h" className="text-lg font-semibold">
          Baseline versions
        </h2>
        <ol className="divide-y rounded-md border" data-testid="baseline-versions">
          {baselines.map((b) => (
            <li key={b.version} className="space-y-1 p-3 text-sm" data-version={b.version}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">
                  Version {b.version}
                  {b.version === baselines[0].version ? " (current)" : ""}
                </span>
                <span className="text-muted-foreground">
                  {fmtDateTime(b.createdAt)}
                  {b.createdByName ? ` by ${b.createdByName}` : ""}
                </span>
              </div>
              <div>
                Finish {fmtDay(b.projectedFinish)} ({targetText(b, fmtDay)}), {b.activityCount}{" "}
                activities.
              </div>
              {b.reason ? (
                <div data-testid="baseline-reason">
                  <span className="font-medium">Reason:</span> {b.reason}
                </div>
              ) : (
                b.version === 1 && <div className="text-muted-foreground">The first baseline.</div>
              )}
              {b.acknowledgement && (
                <div
                  className="rounded border border-amber-300 p-2"
                  data-testid="baseline-acknowledgement"
                >
                  <span className="font-medium">
                    {b.event
                      ? "Approved with the preparation short of the event by"
                      : "Approved with the finish date missed by"}{" "}
                    {b.acknowledgement.shortfallDays} working day
                    {b.acknowledgement.shortfallDays === 1 ? "" : "s"}:
                  </span>{" "}
                  {b.acknowledgement.reason}
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>

      {baselines.length > 1 && (
        <section aria-labelledby="compare-h" className="space-y-2">
          <h2 id="compare-h" className="text-lg font-semibold">
            Compare versions
          </h2>
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-sm">
              <span className="block font-medium">From</span>
              <select
                className={select}
                value={from}
                onChange={(e) => setFrom(Number(e.target.value))}
              >
                {baselines.map((b) => (
                  <option key={b.version} value={b.version}>
                    Version {b.version}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">To</span>
              <select className={select} value={to} onChange={(e) => setTo(Number(e.target.value))}>
                {baselines.map((b) => (
                  <option key={b.version} value={b.version}>
                    Version {b.version}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              onClick={() => void compare()}
              disabled={from === to}
            >
              Compare
            </Button>
          </div>
          {delta &&
            (delta.length === 0 ? (
              <p className="text-sm">No activity dates differ between these versions.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm" data-testid="baseline-delta">
                  <caption className="sr-only">Activities that differ between versions</caption>
                  <thead className="bg-muted text-left">
                    <tr>
                      <th scope="col" className="p-2">
                        Activity
                      </th>
                      <th scope="col" className="p-2">
                        Version {from}
                      </th>
                      <th scope="col" className="p-2">
                        Version {to}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {delta.slice(0, 60).map((d) => (
                      <tr key={d.id} className="border-t">
                        <th scope="row" className="p-2 text-left font-normal">
                          <span className="text-muted-foreground mr-1 tabular-nums">
                            {d.wbsCode}
                          </span>
                          {d.name}
                        </th>
                        <td className="p-2 whitespace-nowrap">
                          {d.before
                            ? `${fmtDay(d.before.start)} to ${fmtDay(d.before.finish)}`
                            : "not in this version"}
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          {d.after
                            ? `${fmtDay(d.after.start)} to ${fmtDay(d.after.finish)}`
                            : "removed"}
                          {d.before && d.after && d.finishShiftCalendarDays !== 0 && (
                            <span className="text-muted-foreground">
                              {" "}
                              ({d.finishShiftCalendarDays > 0 ? "+" : ""}
                              {d.finishShiftCalendarDays} days)
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
        </section>
      )}

      {canBaseline && (
        <section
          aria-labelledby="rebaseline-h"
          className="space-y-3 rounded-md border p-4"
          data-testid="rebaseline-panel"
        >
          <h2 id="rebaseline-h" className="text-lg font-semibold">
            Set a new baseline
          </h2>
          <p className="text-muted-foreground text-sm">
            A new baseline records the plan as it is accepted now (version{" "}
            {baselines[0].version + 1}). Earlier versions are kept exactly as they were. You must
            say why.
          </p>
          {blockers.length > 0 && (
            <div className="space-y-2" role="alert">
              <p className="text-sm font-medium">Fix these first:</p>
              <BlockerList projectId={projectId} blockers={blockers} wizard={false} />
            </div>
          )}
          {needsAck && (
            <div className="space-y-2 rounded border border-amber-300 p-3">
              <p className="text-sm">
                <strong>The finish date is missed.</strong> {readiness!.missedFinish!.message} Say
                why this is acceptable.
              </p>
              <label className="block space-y-1 text-sm">
                <span className="block font-medium">Why is the missed finish acceptable?</span>
                <Textarea
                  value={ack}
                  onChange={(e) => setAck(e.target.value)}
                  rows={2}
                  maxLength={2000}
                />
              </label>
            </div>
          )}
          <label className="block space-y-1 text-sm">
            <span className="block font-medium">Reason for the new baseline</span>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="For example: the sponsor approved moving the venue date."
            />
          </label>
          {error && (
            <div role="alert" className="space-y-2 text-sm">
              <p className="text-destructive">{error}</p>
              {refused && <BlockerList projectId={projectId} blockers={refused} wizard={false} />}
            </div>
          )}
          {confirming ? (
            <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
              This creates version {baselines[0].version + 1}. Continue?
              <Button type="button" onClick={() => void submit()} disabled={busy}>
                Yes, set the new baseline
              </Button>
              <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              disabled={busy || blockers.length > 0 || !reasonOk || !ackOk}
              onClick={() => setConfirming(true)}
              data-testid="rebaseline-button"
            >
              Set new baseline
            </Button>
          )}
        </section>
      )}
    </div>
  );
}
