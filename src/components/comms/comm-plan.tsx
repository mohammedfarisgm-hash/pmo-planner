"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useLabeller } from "@/i18n/labeller";
import { saveCommsAction } from "@/app/(app)/projects/governance-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  COMM_FREQUENCIES,
  MEETING_FREQUENCIES,
  newCommId,
  type CommRowInput,
} from "@/lib/comms/model";
import { useAutosave } from "@/components/wizard/use-generate";
import { GenerateBar, newIdMap } from "@/components/wizard/governance-parts";

export interface CommStakeholderOption {
  id: string;
  name: string;
  quadrant: string;
}
export interface MeetingSeriesView {
  itemId: string;
  label: string;
  frequency: string;
  dates: string[];
}

const select = "border-input bg-background h-9 rounded-md border px-2 text-sm";
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const fmtDate = (d: string, tag: string) =>
  new Date(dayMs(d)).toLocaleDateString(tag, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** One row per recurring meeting, one marker per occurrence, on a shared time axis. */
export function MeetingTimeline({ meetings }: { meetings: MeetingSeriesView[] }) {
  const t = useTranslations("comms");
  const L = useLabeller();
  const tag = useLocale();
  const fmt = (d: string) => fmtDate(d, tag);
  const all = meetings.flatMap((m) => m.dates);
  if (all.length === 0) return null;
  const min = Math.min(...all.map(dayMs));
  const max = Math.max(...all.map(dayMs));
  const span = Math.max(max - min, 86_400_000);
  const pos = (d: string) => ((dayMs(d) - min) / span) * 100;
  // Month ticks along the axis.
  const ticks: { label: string; left: number }[] = [];
  const cur = new Date(min);
  cur.setUTCDate(1);
  for (let guard = 0; guard < 60 && cur.getTime() <= max; guard++) {
    if (cur.getTime() >= min)
      ticks.push({
        label: cur.toLocaleDateString(tag, {
          month: "short",
          year: "2-digit",
          timeZone: "UTC",
        }),
        left: ((cur.getTime() - min) / span) * 100,
      });
    cur.setUTCMonth(cur.getUTCMonth() + 1);
  }
  return (
    <section aria-label={t("meetingsTitle")} className="space-y-2" data-testid="meeting-timeline">
      <h3 className="text-sm font-semibold">{t("meetingsTitle")}</h3>
      <div className="space-y-2 rounded-md border p-3">
        <div className="relative h-4 text-xs text-slate-600" aria-hidden>
          {ticks.map((tick) => (
            <span
              key={tick.label + tick.left}
              className="absolute"
              style={{ left: `${tick.left}%` }}
            >
              {tick.label}
            </span>
          ))}
        </div>
        {meetings.map((m) => (
          <div key={m.itemId} className="grid items-center gap-2 sm:grid-cols-[14rem_1fr]">
            <div className="truncate text-sm" title={m.label}>
              {m.label}{" "}
              <span className="text-muted-foreground">
                {t("series", { frequency: L(m.frequency), n: m.dates.length })}
              </span>
            </div>
            <div
              className="relative h-5 rounded bg-slate-100"
              role="img"
              aria-label={t("seriesLabel", {
                label: m.label,
                n: m.dates.length,
                first: fmt(m.dates[0]),
                last: fmt(m.dates[m.dates.length - 1]),
              })}
            >
              {m.dates.map((d) => (
                <span
                  key={d}
                  title={fmt(d)}
                  data-meeting-date={d}
                  className="absolute top-0.5 size-3.5 -translate-x-1/2 rotate-45 rounded-[2px] bg-indigo-600"
                  style={{ left: `${pos(d)}%` }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">{t("meetingsNote")}</p>
    </section>
  );
}

export function CommPlan({
  projectId,
  initialRows,
  stakeholders,
  meetings,
  hasTimeline,
  canEdit,
  registerSave,
}: {
  projectId: string;
  initialRows: CommRowInput[];
  stakeholders: CommStakeholderOption[];
  meetings: MeetingSeriesView[];
  hasTimeline: boolean;
  canEdit: boolean;
  registerSave: (flush: () => Promise<void>, dirty: () => boolean) => void;
}) {
  const t = useTranslations("comms");
  const tc = useTranslations("wizard.common");
  const L = useLabeller();
  const [rows, setRows] = useState<CommRowInput[]>(initialRows);
  const [series, setSeries] = useState<MeetingSeriesView[]>(meetings);
  const latest = useRef(rows);
  useEffect(() => {
    latest.current = rows;
  });
  const autosave = useAutosave(async () => {
    const sent = latest.current;
    const r = await saveCommsAction(projectId, sent);
    if (!r.ok || !r.data) throw new Error(r.error ?? tc("couldNotSave"));
    const swap = newIdMap(sent, r.data.rows);
    if (swap.size)
      setRows((cur) => cur.map((x) => (swap.get(x.id) ? { ...x, id: swap.get(x.id)! } : x)));
    setSeries(r.data.meetings);
  });
  useEffect(() => registerSave(autosave.flush, () => autosave.status === "saving"));

  const name = useMemo(() => new Map(stakeholders.map((s) => [s.id, s.name])), [stakeholders]);
  const update = (id: string, patch: Partial<CommRowInput>) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    autosave.schedule();
  };
  const add = () => {
    setRows((rs) => [
      ...rs,
      {
        id: newCommId(),
        stakeholderId: null,
        audienceLabel: "",
        informationNeeded: "",
        format: "",
        frequency: "Monthly",
        channel: "",
        ownerRole: "Project Manager",
        isRecurringMeeting: false,
      },
    ]);
    autosave.schedule();
  };
  const remove = (id: string) => {
    setRows((rs) => rs.filter((r) => r.id !== id));
    autosave.schedule();
  };

  return (
    <div className="space-y-4">
      <GenerateBar
        projectId={projectId}
        task="comms"
        label={t("generate")}
        hasData={rows.length > 0}
        canEdit={canEdit}
        flush={autosave.flush}
      />
      {hasTimeline ? (
        <MeetingTimeline meetings={series} />
      ) : (
        rows.some((r) => r.isRecurringMeeting) && (
          <p className="text-muted-foreground text-sm">{t("setDates")}</p>
        )
      )}
      {canEdit && (
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus className="size-4" aria-hidden /> {t("add")}
        </Button>
      )}
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("none")}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[60rem] border-collapse text-sm" data-testid="comm-table">
            <thead className="bg-muted">
              <tr>
                {[
                  t("audience"),
                  t("information"),
                  t("format"),
                  t("frequency"),
                  t("channel"),
                  t("owner"),
                  t("meeting"),
                  "",
                ].map((h) => (
                  <th key={h || "x"} scope="col" className="p-2 text-start font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t align-top" data-testid="comm-row">
                  <td className="space-y-1 p-2">
                    <select
                      className={`${select} w-44`}
                      aria-label={t("stakeholder")}
                      disabled={!canEdit}
                      value={r.stakeholderId ?? ""}
                      onChange={(e) =>
                        update(r.id, {
                          stakeholderId: e.target.value || null,
                          audienceLabel: e.target.value
                            ? (name.get(e.target.value) ?? r.audienceLabel)
                            : r.audienceLabel,
                        })
                      }
                    >
                      <option value="">{t("group")}</option>
                      {stakeholders.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <Input
                      aria-label={t("audienceName")}
                      value={r.audienceLabel}
                      disabled={!canEdit}
                      onChange={(e) => update(r.id, { audienceLabel: e.target.value })}
                    />
                  </td>
                  <td className="p-2">
                    <Input
                      aria-label={t("information")}
                      value={r.informationNeeded}
                      disabled={!canEdit}
                      onChange={(e) => update(r.id, { informationNeeded: e.target.value })}
                    />
                  </td>
                  <td className="p-2">
                    <Input
                      aria-label={t("format")}
                      value={r.format}
                      disabled={!canEdit}
                      onChange={(e) => update(r.id, { format: e.target.value })}
                    />
                  </td>
                  <td className="p-2">
                    <select
                      className={select}
                      aria-label={t("frequency")}
                      disabled={!canEdit}
                      value={r.frequency}
                      onChange={(e) => {
                        const frequency = e.target.value as CommRowInput["frequency"];
                        // A meeting must repeat; changing to a non-repeating frequency makes it a plain item.
                        update(r.id, {
                          frequency,
                          isRecurringMeeting:
                            r.isRecurringMeeting &&
                            (MEETING_FREQUENCIES as readonly string[]).includes(frequency),
                        });
                      }}
                    >
                      {COMM_FREQUENCIES.map((f) => (
                        <option key={f} value={f}>
                          {L(f)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2">
                    <Input
                      aria-label={t("channel")}
                      value={r.channel}
                      disabled={!canEdit}
                      onChange={(e) => update(r.id, { channel: e.target.value })}
                    />
                  </td>
                  <td className="p-2">
                    <Input
                      aria-label={t("owner")}
                      value={r.ownerRole}
                      disabled={!canEdit}
                      onChange={(e) => update(r.id, { ownerRole: e.target.value })}
                    />
                  </td>
                  <td className="p-2">
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        disabled={
                          !canEdit ||
                          !(MEETING_FREQUENCIES as readonly string[]).includes(r.frequency)
                        }
                        checked={r.isRecurringMeeting}
                        onChange={(e) => update(r.id, { isRecurringMeeting: e.target.checked })}
                      />
                      <span className="text-xs">{t("recurring")}</span>
                    </label>
                  </td>
                  <td className="p-2">
                    {canEdit && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("delete", { audience: r.audienceLabel })}
                        onClick={() => remove(r.id)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-muted-foreground text-xs" aria-live="polite">
        {autosave.status === "error" ? tc("notSaved", { error: autosave.error ?? "" }) : ""}
      </p>
    </div>
  );
}
