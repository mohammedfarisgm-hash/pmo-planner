import type { Rag } from "@/lib/progress/metrics";
import { PROGRESS_STATUS_LABEL, type ProgressStatus } from "@/lib/progress/rules";

/** "Mon 15 Mar 2027" for a calendar day, read in UTC so no time zone can move it. */
export function fmtDay(day: string | null | undefined): string {
  if (!day) return "-";
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

const RAG_TEXT: Record<Rag, { label: string; classes: string }> = {
  GREEN: {
    label: "Green: on track",
    classes:
      "border-emerald-400 bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
  },
  AMBER: {
    label: "Amber: at risk",
    classes: "border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
  },
  RED: {
    label: "Red: off track",
    classes: "border-red-400 bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-100",
  },
};

/** The RAG status as words as well as colour. */
export function RagBadge({ rag, reasons }: { rag: Rag | null; reasons?: readonly string[] }) {
  if (!rag)
    return (
      <span className="rounded-full border px-2 py-0.5 text-xs" data-testid="rag">
        Not tracked yet
      </span>
    );
  const t = RAG_TEXT[rag];
  return (
    <span
      className={`rounded-full border px-2 py-0.5 text-xs font-medium ${t.classes}`}
      title={reasons?.length ? reasons.join(" ") : undefined}
      data-testid="rag"
      data-rag={rag}
    >
      {t.label}
    </span>
  );
}

const STATUS_CLASSES: Record<ProgressStatus, string> = {
  NOT_STARTED: "border-slate-300 text-slate-700 dark:text-slate-300",
  IN_PROGRESS: "border-blue-300 bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-100",
  BLOCKED: "border-red-300 bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100",
  DONE: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
};

export function StatusBadge({ status }: { status: ProgressStatus }) {
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_CLASSES[status]}`}>
      {PROGRESS_STATUS_LABEL[status]}
    </span>
  );
}

/** A thin bar with the number beside it, so colour is never the only signal. */
export function PercentBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <div
        className="bg-muted h-2 w-32 overflow-hidden rounded-full"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
      >
        <div className="h-full bg-blue-600" style={{ width: `${value}%` }} />
      </div>
      <span className="text-sm tabular-nums">{value}%</span>
    </div>
  );
}
