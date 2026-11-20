"use client";

import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { enumLabel } from "@/i18n/enum-label";
import { useLabeller } from "@/i18n/labeller";
import { screenText } from "@/lib/screen-text";
import {
  assignActivityAction,
  progressHistoryAction,
  updateProgressAction,
} from "@/app/(app)/projects/tracking-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PROGRESS_STATUSES, type ProgressStatus } from "@/lib/progress/rules";
import type { TrackedRow, TrackingView } from "@/lib/progress/view-types";
import { StatusBadge, fmtDateTime, fmtDay } from "./format";
import { ReplanPanel } from "./replan-panel";

const select = "border-input bg-background h-9 rounded-md border px-2 text-sm";

type Filter = "all" | "mine" | "overdue" | "blocked";

interface Form {
  status: ProgressStatus;
  percent: string;
  start: string;
  finish: string;
  comment: string;
}

function formFor(r: TrackedRow): Form {
  return {
    status: r.status,
    percent: String(r.percentComplete),
    start: r.actualStart ?? "",
    finish: r.actualFinish ?? "",
    comment: "",
  };
}

/**
 * Progress tracking: status, percent complete, actual dates and a comment per activity. Team members see
 * (and can update) their own assigned work; whoever can edit the plan can update everything and assign it.
 * The server decides what is allowed; the form only offers what the person may do.
 */
export function ProgressTable({ projectId, view }: { projectId: string; view: TrackingView }) {
  const router = useRouter();
  const t = useTranslations("tracking.progress");
  const tc = useTranslations("wizard.common");
  const te = useTranslations("enums");
  const tag = useLocale();
  const L = useLabeller();
  const [filter, setFilter] = useState<Filter>(view.canReportAll ? "all" : "mine");
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [history, setHistory] = useState<
    Record<
      string,
      {
        id: string;
        at: string;
        by: string;
        status: ProgressStatus;
        percentComplete: number;
        comment: string | null;
      }[]
    >
  >({});

  const overdue = useMemo(() => new Set(view.overdue.map((r) => r.id)), [view.overdue]);
  const leaves = view.rows.filter((r) => r.isLeaf);
  const shown = leaves.filter((r) =>
    filter === "mine"
      ? r.assigneeId === view.userId
      : filter === "overdue"
        ? overdue.has(r.id)
        : filter === "blocked"
          ? r.status === "BLOCKED"
          : true
  );
  const mayUpdate = (r: TrackedRow) =>
    view.canReportAll || (view.canUpdateProgress && r.assigneeId === view.userId);

  const start = (r: TrackedRow) => {
    setOpen(r.id);
    setForm(formFor(r));
    setError(null);
    setNotice(null);
  };
  const save = async (r: TrackedRow) => {
    if (!form) return;
    setBusy(true);
    setError(null);
    const point = r.kind === "milestone" || r.kind === "gate";
    const res = await updateProgressAction(projectId, r.id, {
      status: form.status,
      percentComplete: point ? (form.status === "DONE" ? 100 : 0) : Number(form.percent),
      actualStart: form.start || null,
      actualFinish: form.finish || null,
      comment: form.comment || undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ? screenText(res.error, L) : t("couldNotSave"));
      return;
    }
    setNotice(
      res.data?.adjustments.length
        ? res.data.adjustments.map((note) => screenText(note, L)).join(" ")
        : t("saved")
    );
    setOpen(null);
    router.refresh();
  };
  const assign = async (r: TrackedRow, userId: string) => {
    setError(null);
    const res = await assignActivityAction(projectId, r.id, userId || null);
    if (!res.ok) setError(res.error ?? t("couldNotAssign"));
    else router.refresh();
  };
  const loadHistory = async (r: TrackedRow) => {
    const res = await progressHistoryAction(projectId, r.id);
    if (res.ok && res.data) setHistory((h) => ({ ...h, [r.id]: res.data! }));
  };

  if (view.projectStatus === "DRAFT" || view.projectStatus === "PLANNING")
    return <p className="text-muted-foreground text-sm">{t("notBaselined")}</p>;

  return (
    <div className="space-y-4">
      <ReplanPanel projectId={projectId} replan={view.replan} canEdit={view.canEdit} />
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("filterLabel")}>
        {(
          [
            ["all", t("filterAll")],
            ["mine", t("filterMine")],
            ["overdue", t("filterOverdue", { n: view.overdue.length })],
            ["blocked", t("filterBlocked")],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant={filter === id ? "default" : "outline"}
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {error && !open && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {shown.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {filter === "mine" ? t("emptyMine") : filter === "all" ? t("emptyAll") : t("emptyFilter")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[56rem] text-sm" data-testid="progress-table">
            <caption className="sr-only">{t("caption")}</caption>
            <thead className="bg-muted text-start">
              <tr>
                {[
                  t("activity"),
                  t("assignedTo"),
                  t("status"),
                  t("done"),
                  t("plannedFinish"),
                  t("baselineFinish"),
                  "",
                ].map((h) => (
                  <th key={h || "x"} scope="col" className="p-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const point = r.kind === "milestone" || r.kind === "gate";
                return (
                  <Fragment key={r.id}>
                    <tr
                      className="border-t align-top"
                      data-testid="progress-row"
                      data-activity={r.id}
                      data-overdue={overdue.has(r.id) ? "true" : undefined}
                    >
                      <th scope="row" className="p-2 text-start font-normal">
                        <span className="text-muted-foreground me-1 tabular-nums">{r.code}</span>
                        {r.name}
                        {overdue.has(r.id) && (
                          <span className="ms-2 rounded border border-red-300 px-1 text-xs text-red-800 dark:text-red-300">
                            {t("overdueTag")}
                          </span>
                        )}
                      </th>
                      <td className="p-2">
                        {view.canReportAll ? (
                          <select
                            className={select}
                            aria-label={t("assignedToFor", { activity: `${r.code} ${r.name}` })}
                            value={r.assigneeId ?? ""}
                            onChange={(e) => void assign(r, e.target.value)}
                          >
                            <option value="">{t("nobody")}</option>
                            {/* Work assigned earlier to someone who can no longer take it (now a Viewer): shown, not offered. */}
                            {r.assigneeId && !view.members.some((m) => m.id === r.assigneeId) && (
                              <option value={r.assigneeId} disabled>
                                {r.assigneeName ?? t("nobody")}
                              </option>
                            )}
                            {view.members.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          (r.assigneeName ?? t("nobody"))
                        )}
                      </td>
                      <td className="p-2">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="p-2 tabular-nums">{point ? "" : `${r.percentComplete}%`}</td>
                      <td className="p-2 whitespace-nowrap">{fmtDay(r.plannedFinish, tag)}</td>
                      <td className="p-2 whitespace-nowrap">{fmtDay(r.baselineFinish, tag)}</td>
                      <td className="p-2 whitespace-nowrap">
                        {mayUpdate(r) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => (open === r.id ? setOpen(null) : start(r))}
                            aria-expanded={open === r.id}
                          >
                            {t("update")}
                          </Button>
                        )}{" "}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => void loadHistory(r)}
                          aria-label={t("historyFor", { activity: `${r.code} ${r.name}` })}
                        >
                          {t("history")}
                        </Button>
                      </td>
                    </tr>
                    {open === r.id && form && (
                      <tr className="bg-muted/40" data-testid="progress-form">
                        <td colSpan={7} className="space-y-3 p-3">
                          <div className="flex flex-wrap items-end gap-3">
                            <label className="space-y-1 text-sm">
                              <span className="block font-medium">{t("status")}</span>
                              <select
                                className={select}
                                value={form.status}
                                onChange={(e) =>
                                  setForm({ ...form, status: e.target.value as ProgressStatus })
                                }
                              >
                                {PROGRESS_STATUSES.filter(
                                  (s) => !point || s === "NOT_STARTED" || s === "DONE"
                                ).map((s) => (
                                  <option key={s} value={s}>
                                    {enumLabel(te, "progressStatus", s)}
                                  </option>
                                ))}
                              </select>
                            </label>
                            {!point && (
                              <label className="space-y-1 text-sm">
                                <span className="block font-medium">{t("percent")}</span>
                                <Input
                                  type="number"
                                  min={0}
                                  max={100}
                                  step={1}
                                  className="w-28"
                                  value={form.percent}
                                  onChange={(e) => setForm({ ...form, percent: e.target.value })}
                                />
                              </label>
                            )}
                            <label className="space-y-1 text-sm">
                              <span className="block font-medium">{t("actualStart")}</span>
                              <Input
                                type="date"
                                max={view.today}
                                className="w-44"
                                value={form.start}
                                onChange={(e) => setForm({ ...form, start: e.target.value })}
                              />
                            </label>
                            <label className="space-y-1 text-sm">
                              <span className="block font-medium">{t("actualFinish")}</span>
                              <Input
                                type="date"
                                max={view.today}
                                className="w-44"
                                value={form.finish}
                                onChange={(e) => setForm({ ...form, finish: e.target.value })}
                              />
                            </label>
                          </div>
                          <label className="block space-y-1 text-sm">
                            <span className="block font-medium">{t("comment")}</span>
                            <Input
                              value={form.comment}
                              maxLength={2000}
                              onChange={(e) => setForm({ ...form, comment: e.target.value })}
                            />
                          </label>
                          {error && (
                            <p role="alert" className="text-destructive text-sm">
                              {error}
                            </p>
                          )}
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={busy}
                              onClick={() => void save(r)}
                            >
                              {t("save")}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setOpen(null)}
                            >
                              {tc("cancel")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )}
                    {history[r.id] && (
                      <tr data-testid="progress-history">
                        <td colSpan={7} className="p-3 text-xs">
                          {history[r.id].length === 0 ? (
                            t("noUpdates")
                          ) : (
                            <ul className="space-y-1">
                              {history[r.id].map((h) => (
                                <li key={h.id}>
                                  {t("historyLine", {
                                    at: fmtDateTime(h.at, tag),
                                    by: h.by,
                                    status: enumLabel(te, "progressStatus", h.status),
                                    percent: h.percentComplete,
                                  })}
                                  {h.comment ? `. ${h.comment}` : ""}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
