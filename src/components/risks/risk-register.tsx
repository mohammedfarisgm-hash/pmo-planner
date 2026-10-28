"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { saveRisksAction } from "@/app/(app)/projects/governance-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  CATEGORY_LABELS,
  LEVEL_LABELS,
  RISK_CATEGORIES,
  RISK_STATUSES,
  RISK_STRATEGIES,
  STATUS_LABELS,
  STRATEGY_LABELS,
  heatMap,
  levelCounts,
  newRiskId,
  riskLevel,
  riskScore,
  sortByScore,
  withScore,
  type RiskLevel,
  type RiskRow,
  type RiskRowInput,
} from "@/lib/risks/model";
import { useAutosave } from "@/components/wizard/use-generate";
import { GenerateBar, newIdMap } from "@/components/wizard/governance-parts";

export interface RiskWorkstream {
  id: string;
  name: string;
}
export interface RiskActivity {
  id: string;
  wbsCode: string;
  name: string;
  workstreamId: string;
}

const LEVEL_STYLE: Record<RiskLevel, string> = {
  LOW: "bg-emerald-100 text-emerald-900 border-emerald-300",
  MEDIUM: "bg-yellow-100 text-yellow-900 border-yellow-300",
  HIGH: "bg-orange-200 text-orange-950 border-orange-400",
  CRITICAL: "bg-red-300 text-red-950 border-red-500",
};

const select = "border-input bg-background h-9 rounded-md border px-2 text-sm";

export function LevelBadge({ score }: { score: number }) {
  const level = riskLevel(score);
  return (
    <span
      className={`inline-block rounded border px-2 py-0.5 text-xs font-medium ${LEVEL_STYLE[level]}`}
    >
      {score} {LEVEL_LABELS[level]}
    </span>
  );
}

/** 5x5 heat map: click a cell to filter the register to its risks (click again to clear). */
export function HeatMap({
  risks,
  selected,
  onSelect,
}: {
  risks: RiskRow[];
  selected: string | null;
  onSelect: (cell: string | null) => void;
}) {
  const grid = useMemo(() => heatMap(risks), [risks]);
  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <div
          className="text-muted-foreground flex rotate-180 items-center text-xs [writing-mode:vertical-rl]"
          aria-hidden
        >
          Impact
        </div>
        <table
          className="border-separate border-spacing-1"
          data-testid="heat-map"
          aria-label="Risk heat map: impact by likelihood"
        >
          <tbody>
            {grid.map((row) => (
              <tr key={row[0].impact}>
                <th scope="row" className="text-muted-foreground w-5 text-xs font-normal">
                  {row[0].impact}
                </th>
                {row.map((c) => {
                  const key = `${c.likelihood}-${c.impact}`;
                  const on = selected === key;
                  return (
                    <td key={key}>
                      <button
                        type="button"
                        onClick={() => onSelect(on ? null : key)}
                        aria-pressed={on}
                        aria-label={`Likelihood ${c.likelihood}, impact ${c.impact}, ${LEVEL_LABELS[c.level]}: ${c.riskIds.length} risk${c.riskIds.length === 1 ? "" : "s"}`}
                        data-count={c.riskIds.length}
                        className={`size-12 rounded border text-sm font-semibold ${LEVEL_STYLE[c.level]} ${on ? "ring-2 ring-slate-900" : ""}`}
                      >
                        {c.riskIds.length > 0 ? c.riskIds.length : ""}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              {[1, 2, 3, 4, 5].map((l) => (
                <th key={l} scope="col" className="text-muted-foreground text-xs font-normal">
                  {l}
                </th>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="text-muted-foreground text-center text-xs">
        Likelihood (closed risks are not shown)
      </p>
    </div>
  );
}

export function RiskRegister({
  projectId,
  initialRows,
  workstreams,
  activities,
  canEdit,
  registerSave,
}: {
  projectId: string;
  initialRows: RiskRow[];
  workstreams: RiskWorkstream[];
  activities: RiskActivity[];
  canEdit: boolean;
  registerSave: (flush: () => Promise<void>, dirty: () => boolean) => void;
}) {
  const [rows, setRows] = useState<RiskRow[]>(initialRows);
  const [open, setOpen] = useState<string | null>(null);
  const [cell, setCell] = useState<string | null>(null);
  const latest = useRef(rows);
  useEffect(() => {
    latest.current = rows;
  });

  const autosave = useAutosave(async () => {
    const sent = latest.current;
    const r = await saveRisksAction(
      projectId,
      sent.map((x) => {
        // Score and level are derived on the server; they are not part of what it accepts.
        const { score, level, ...rest } = x;
        void score;
        void level;
        return rest;
      })
    );
    if (!r.ok || !r.data) throw new Error(r.error ?? "Could not save");
    const swap = newIdMap(sent, r.data.rows);
    if (swap.size) {
      setRows((cur) => cur.map((x) => (swap.get(x.id) ? { ...x, id: swap.get(x.id)! } : x)));
      setOpen((o) => (o && swap.get(o) ? swap.get(o)! : o));
    }
  });
  useEffect(() => registerSave(autosave.flush, () => autosave.status === "saving"));

  const wsName = useMemo(() => new Map(workstreams.map((w) => [w.id, w.name])), [workstreams]);
  const counts = useMemo(() => levelCounts(rows), [rows]);

  const update = (id: string, patch: Partial<RiskRowInput>) => {
    setRows((rs) => rs.map((r) => (r.id === id ? withScore({ ...r, ...patch }) : r)));
    autosave.schedule();
  };
  const add = () => {
    const id = newRiskId();
    setRows((rs) => [
      ...rs,
      withScore({
        id,
        title: "",
        description: "",
        category: "SCHEDULE",
        cause: "",
        likelihood: 3,
        impact: 3,
        strategy: "MITIGATE",
        mitigationActions: "",
        ownerRole: "",
        status: "OPEN",
        trigger: "",
        workstreamId: workstreams[0]?.id ?? null,
        activityIds: [],
      }),
    ]);
    setOpen(id);
    autosave.schedule();
  };
  const remove = (id: string) => {
    setRows((rs) => rs.filter((r) => r.id !== id));
    autosave.schedule();
  };

  const shown = sortByScore(
    rows.filter((r) => {
      if (!cell) return true;
      return `${r.likelihood}-${r.impact}` === cell && r.status !== "CLOSED";
    })
  );

  return (
    <div className="space-y-4">
      <GenerateBar
        projectId={projectId}
        task="risks"
        label="Generate risk register"
        hasData={rows.length > 0}
        canEdit={canEdit}
        flush={autosave.flush}
      />
      <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
        <HeatMap risks={rows} selected={cell} onSelect={setCell} />
        <div className="space-y-2">
          <p className="text-sm" data-testid="risk-summary">
            {rows.length} risk{rows.length === 1 ? "" : "s"}.{" "}
            {(["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).map((l) => (
              <span
                key={l}
                className={`mr-1 inline-block rounded border px-2 py-0.5 text-xs ${LEVEL_STYLE[l]}`}
              >
                {counts[l]} {LEVEL_LABELS[l]}
              </span>
            ))}
          </p>
          {cell && (
            <p className="text-sm">
              Showing risks at likelihood {cell.split("-")[0]}, impact {cell.split("-")[1]}.{" "}
              <button type="button" className="underline" onClick={() => setCell(null)}>
                Show all
              </button>
            </p>
          )}
          {canEdit && (
            <Button type="button" variant="outline" size="sm" onClick={add}>
              <Plus className="size-4" aria-hidden /> Add a risk
            </Button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No risks yet.</p>
      ) : (
        <ul className="divide-y rounded-md border" data-testid="risk-list">
          {shown.map((r) => {
            const isOpen = open === r.id;
            const wsActs = activities.filter((a) => a.workstreamId === r.workstreamId);
            return (
              <li key={r.id} className="p-3" data-testid="risk-row">
                <div className="flex flex-wrap items-center gap-3">
                  <LevelBadge score={r.score} />
                  <button
                    type="button"
                    className="min-w-48 flex-1 text-left font-medium"
                    aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : r.id)}
                  >
                    {r.title || <span className="text-muted-foreground">(untitled risk)</span>}
                  </button>
                  <span className="text-muted-foreground text-xs">
                    {wsName.get(r.workstreamId ?? "") ?? "No workstream"} ·{" "}
                    {CATEGORY_LABELS[r.category]} · {STATUS_LABELS[r.status]}
                  </span>
                  {canEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete risk ${r.title}`}
                      onClick={() => remove(r.id)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  )}
                </div>
                {isOpen && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm sm:col-span-2">
                      Title
                      <Input
                        value={r.title}
                        disabled={!canEdit}
                        maxLength={200}
                        onChange={(e) => update(r.id, { title: e.target.value })}
                      />
                    </label>
                    <label className="space-y-1 text-sm sm:col-span-2">
                      Description
                      <Textarea
                        value={r.description}
                        disabled={!canEdit}
                        rows={2}
                        onChange={(e) => update(r.id, { description: e.target.value })}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      Category
                      <select
                        className={`${select} w-full`}
                        value={r.category}
                        disabled={!canEdit}
                        onChange={(e) =>
                          update(r.id, { category: e.target.value as RiskRow["category"] })
                        }
                      >
                        {RISK_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {CATEGORY_LABELS[c]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      Workstream
                      <select
                        className={`${select} w-full`}
                        value={r.workstreamId ?? ""}
                        disabled={!canEdit}
                        onChange={(e) =>
                          update(r.id, { workstreamId: e.target.value || null, activityIds: [] })
                        }
                      >
                        <option value="">None</option>
                        {workstreams.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      Likelihood (1 to 5)
                      <select
                        className={`${select} w-full`}
                        aria-label={`Likelihood for ${r.title}`}
                        value={r.likelihood}
                        disabled={!canEdit}
                        onChange={(e) => update(r.id, { likelihood: Number(e.target.value) })}
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      Impact (1 to 5)
                      <select
                        className={`${select} w-full`}
                        aria-label={`Impact for ${r.title}`}
                        value={r.impact}
                        disabled={!canEdit}
                        onChange={(e) => update(r.id, { impact: Number(e.target.value) })}
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="text-muted-foreground text-xs sm:col-span-2">
                      Score = likelihood x impact = {riskScore(r.likelihood, r.impact)} (calculated,
                      not typed).
                    </p>
                    <label className="space-y-1 text-sm">
                      Response strategy
                      <select
                        className={`${select} w-full`}
                        value={r.strategy}
                        disabled={!canEdit}
                        onChange={(e) =>
                          update(r.id, { strategy: e.target.value as RiskRow["strategy"] })
                        }
                      >
                        {RISK_STRATEGIES.map((s) => (
                          <option key={s} value={s}>
                            {STRATEGY_LABELS[s]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      Status
                      <select
                        className={`${select} w-full`}
                        value={r.status}
                        disabled={!canEdit}
                        onChange={(e) =>
                          update(r.id, { status: e.target.value as RiskRow["status"] })
                        }
                      >
                        {RISK_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABELS[s]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm sm:col-span-2">
                      Cause
                      <Input
                        value={r.cause}
                        disabled={!canEdit}
                        onChange={(e) => update(r.id, { cause: e.target.value })}
                      />
                    </label>
                    <label className="space-y-1 text-sm sm:col-span-2">
                      Mitigation actions
                      <Textarea
                        value={r.mitigationActions}
                        disabled={!canEdit}
                        rows={2}
                        onChange={(e) => update(r.id, { mitigationActions: e.target.value })}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      Owner (a role)
                      <Input
                        value={r.ownerRole}
                        disabled={!canEdit}
                        onChange={(e) => update(r.id, { ownerRole: e.target.value })}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      Trigger (early warning)
                      <Input
                        value={r.trigger}
                        disabled={!canEdit}
                        onChange={(e) => update(r.id, { trigger: e.target.value })}
                      />
                    </label>
                    <fieldset className="sm:col-span-2">
                      <legend className="text-sm">
                        Linked activities (in the same workstream)
                      </legend>
                      {wsActs.length === 0 ? (
                        <p className="text-muted-foreground text-xs">
                          Choose a workstream with activities to link them.
                        </p>
                      ) : (
                        <div className="mt-1 grid max-h-40 gap-1 overflow-auto sm:grid-cols-2">
                          {wsActs.map((a) => (
                            <label key={a.id} className="flex items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                disabled={!canEdit}
                                checked={r.activityIds.includes(a.id)}
                                onChange={(e) =>
                                  update(r.id, {
                                    activityIds: e.target.checked
                                      ? [...r.activityIds, a.id].slice(0, 20)
                                      : r.activityIds.filter((x) => x !== a.id),
                                  })
                                }
                              />
                              <span>
                                {a.wbsCode} {a.name}
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                    </fieldset>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-muted-foreground text-xs" aria-live="polite">
        {autosave.status === "error" ? `Not saved: ${autosave.error}` : ""}
      </p>
    </div>
  );
}
