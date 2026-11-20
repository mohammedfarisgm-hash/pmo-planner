"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { enumLabel } from "@/i18n/enum-label";
import { useLabeller } from "@/i18n/labeller";
import { blockerText } from "@/lib/baseline/readiness-text";
import { screenText } from "@/lib/screen-text";
import {
  approveChangeAction,
  refreshChangeAction,
  rejectChangeAction,
  withdrawChangeAction,
} from "@/app/(app)/projects/change-actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MIN_REASON_LENGTH, type Blocker } from "@/lib/baseline/readiness";
import type { ChangeRequestView } from "@/lib/change/view-types";
import { fmtDateTime } from "@/components/tracking/format";
import { ImpactView } from "./impact-view";

const STATUS_CLASS: Record<ChangeRequestView["status"], string> = {
  PENDING: "border-sky-400 bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100",
  APPROVED:
    "border-emerald-400 bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
  REJECTED: "border-red-400 bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-100",
  WITHDRAWN: "border-zinc-400 bg-zinc-100 text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100",
};

const longEnough = (s: string) => s.trim().length >= MIN_REASON_LENGTH;

/** One change request: what it asks, its impact, and the controls its viewer is allowed to use. */
export function ChangeRequestCard({
  projectId,
  request: r,
  nextVersion,
}: {
  projectId: string;
  request: ChangeRequestView;
  nextVersion: number;
}) {
  const router = useRouter();
  const t = useTranslations("changes.card");
  const tr = useTranslations("tracking.readiness");
  const tc = useTranslations("wizard.common");
  const te = useTranslations("enums");
  const L = useLabeller();
  const tag = useLocale();
  const statusText = enumLabel(te, "changeStatus", r.status);
  const [comment, setComment] = useState("");
  const [selfReason, setSelfReason] = useState("");
  const [ack, setAck] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<Pick<Blocker, "kind" | "message">[] | null>(null);

  const needsAck = !!r.impact.missedFinish;
  const approveReady =
    (!r.needsSelfApprovalReason || longEnough(selfReason)) && (!needsAck || longEnough(ack));

  const run = async (
    fn: () => Promise<{ ok: boolean; error?: string; readiness?: { blockers: Blocker[] } }>
  ) => {
    setBusy(true);
    setError(null);
    setRefused(null);
    const res = await fn();
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? t("didNotWork"));
      if (res.readiness) setRefused(res.readiness.blockers);
      router.refresh(); // a "needs refresh" refusal changes what this card shows
      return;
    }
    router.refresh();
  };

  return (
    <li
      className="space-y-3 rounded-md border p-4"
      data-testid="change-request"
      data-number={r.number}
      data-status={r.status}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          #{r.number} {r.title}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          {r.needsRefresh && (
            <span
              className="rounded-full border border-amber-400 bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100"
              data-testid="needs-refresh"
            >
              {t("needsRefresh")}
            </span>
          )}
          <span
            className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_CLASS[r.status]}`}
            data-testid="change-status"
          >
            {statusText}
          </span>
        </div>
      </div>
      <p className="text-muted-foreground text-sm">
        {t("raisedBy", {
          name: r.raisedByName ?? t("formerMember"),
          at: fmtDateTime(r.createdAt, tag),
          v: r.baseVersion,
        })}
      </p>
      <p className="text-sm">
        <span className="font-medium">{t("reason")}</span> {r.reason}
      </p>

      <ImpactView impact={r.impact} decision={r.status} />

      {r.status !== "PENDING" && (
        <div className="rounded border p-2 text-sm" data-testid="decision">
          <div className="font-medium">
            {statusText}
            {r.decidedByName ? " " + t("by", { name: r.decidedByName }) : ""}
            {r.decidedAt ? " " + t("on", { at: fmtDateTime(r.decidedAt, tag) }) : ""}
            {r.resultingVersion
              ? tc("listSeparator") + t("creating", { v: r.resultingVersion })
              : ""}
          </div>
          {r.decisionComment && <div>{r.decisionComment}</div>}
          {r.selfApproved && r.selfApprovalReason && (
            <div data-testid="self-approval">
              <span className="font-medium">{t("selfApproved")}</span> {r.selfApprovalReason}
            </div>
          )}
          {r.acknowledgementReason && (
            <div>
              <span className="font-medium">{t("acknowledged")}</span> {r.acknowledgementReason}
            </div>
          )}
        </div>
      )}

      {r.status === "PENDING" && (
        <div className="space-y-3 border-t pt-3">
          {r.needsRefresh && (
            <p className="text-sm text-amber-900 dark:text-amber-100" role="status">
              {t("stale")} {r.can.refresh ? t("staleRefresh") : t("staleAsk")}
            </p>
          )}
          {r.can.refresh && (
            <Button
              type="button"
              variant={r.needsRefresh ? "default" : "outline"}
              size="sm"
              disabled={busy}
              onClick={() => run(() => refreshChangeAction(projectId, r.id))}
            >
              {t("refresh")}
            </Button>
          )}

          {r.can.approve && (
            <div className="space-y-2">
              {r.needsSelfApprovalReason && (
                <label className="block space-y-1 text-sm">
                  <span className="font-medium">{t("selfWhy")}</span>
                  <Textarea
                    value={selfReason}
                    onChange={(e) => setSelfReason(e.target.value)}
                    rows={2}
                    aria-label={t("selfWhyLabel")}
                  />
                  <span className="text-muted-foreground block text-xs">{t("selfSaved")}</span>
                </label>
              )}
              {needsAck && (
                <label className="block space-y-1 text-sm">
                  <span className="font-medium">
                    {r.impact.event ? t("ackEvent") : t("ackFinish")}
                  </span>
                  <Textarea
                    value={ack}
                    onChange={(e) => setAck(e.target.value)}
                    rows={2}
                    aria-label={t("ackLabel")}
                  />
                </label>
              )}
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{t("comment")}</span>
                <Textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={2}
                  aria-label={t("commentLabel")}
                />
              </label>
              <Button
                type="button"
                disabled={busy || !approveReady}
                onClick={() =>
                  run(() =>
                    approveChangeAction(projectId, r.id, {
                      impactHash: r.impactHash,
                      comment: comment || undefined,
                      selfApprovalReason: r.needsSelfApprovalReason ? selfReason : undefined,
                      acknowledgementReason: needsAck ? ack : undefined,
                    })
                  )
                }
              >
                {t("approve", { v: nextVersion })}
              </Button>
            </div>
          )}
          {!r.can.approve && r.approveBlockedReason && (
            <p className="text-muted-foreground text-sm" data-testid="approve-blocked">
              {screenText(r.approveBlockedReason, L)}
            </p>
          )}

          {r.can.reject && (
            <div className="space-y-2">
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{t("rejectReason")}</span>
                <Textarea
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  rows={2}
                  aria-label={t("rejectReason")}
                />
              </label>
              <Button
                type="button"
                variant="outline"
                disabled={busy || !longEnough(rejectReason)}
                onClick={() => run(() => rejectChangeAction(projectId, r.id, rejectReason))}
              >
                {t("reject")}
              </Button>
            </div>
          )}
          {r.can.withdraw && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => run(() => withdrawChangeAction(projectId, r.id))}
            >
              {t("withdraw")}
            </Button>
          )}

          {error && (
            <p
              role="alert"
              className="text-sm text-red-700 dark:text-red-300"
              data-testid="change-error"
            >
              {error}
            </p>
          )}
          {refused && refused.length > 0 && (
            <ul
              className="space-y-1 text-sm"
              aria-label={tr("thingsToFix")}
              data-testid="approve-blockers"
            >
              {refused.map((b, i) => (
                <li
                  key={i}
                  className="rounded border border-red-300 bg-red-50 p-2 text-red-900 dark:bg-red-950 dark:text-red-100"
                >
                  {blockerText(b, L)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
