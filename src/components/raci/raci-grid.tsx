"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { enumLabel } from "@/i18n/enum-label";
import { saveRaciAction } from "@/app/(app)/projects/governance-actions";
import {
  RACI_LETTER,
  isAccountableRole,
  nextRole,
  roleOf,
  setRole,
  validateRaci,
  type RaciCell,
  type RaciRole,
  type RaciViolation,
} from "@/lib/raci/model";
import { useAutosave } from "@/components/wizard/use-generate";
import { GenerateBar } from "@/components/wizard/governance-parts";

export interface RaciActivityRow {
  id: string;
  wbsCode: string;
  name: string;
  ownerRole: string;
  isGate: boolean;
  standardKey: string | null;
  approverStakeholderId: string | null;
  workstreamId: string;
  workstreamName: string;
}
export interface RaciStakeholderCol {
  id: string;
  name: string;
  roleTitle: string;
}

const STYLE: Record<RaciRole, string> = {
  RESPONSIBLE: "bg-blue-100 text-blue-900 border-blue-300",
  ACCOUNTABLE: "bg-emerald-100 text-emerald-900 border-emerald-400 font-bold",
  ACCOUNTABLE_RESPONSIBLE: "bg-teal-100 text-teal-900 border-teal-500 font-bold",
  CONSULTED: "bg-amber-100 text-amber-900 border-amber-300",
  INFORMED: "bg-slate-100 text-slate-700 border-slate-300",
};

/**
 * The RACI matrix: activities down, stakeholders across. A cell cycles empty, R, A, C, I and back on
 * click or Enter/Space. Violations (no or several Accountable, no Responsible) are recomputed on every
 * change with the same rules the server uses, and the row is highlighted with a text reason.
 */
export function RaciGrid({
  projectId,
  activities,
  stakeholders,
  initialCells,
  canEdit,
  registerSave,
}: {
  projectId: string;
  activities: RaciActivityRow[];
  stakeholders: RaciStakeholderCol[];
  initialCells: RaciCell[];
  canEdit: boolean;
  registerSave: (flush: () => Promise<void>, dirty: () => boolean) => void;
}) {
  const t = useTranslations("raci");
  const tc = useTranslations("wizard.common");
  const te = useTranslations("enums");
  const [cells, setCells] = useState<RaciCell[]>(initialCells);
  const latest = useRef(cells);
  useEffect(() => {
    latest.current = cells;
  });
  const autosave = useAutosave(async () => {
    const r = await saveRaciAction(projectId, latest.current);
    if (!r.ok) throw new Error(r.error ?? tc("couldNotSave"));
  });
  useEffect(() => registerSave(autosave.flush, () => autosave.status === "saving"));

  const violations = useMemo(() => validateRaci(activities, cells), [activities, cells]);
  const byActivity = useMemo(() => {
    const m = new Map<string, RaciViolation[]>();
    for (const v of violations) m.set(v.activityId, [...(m.get(v.activityId) ?? []), v]);
    return m;
  }, [violations]);
  // What is wrong, in the person's language (the rule itself is `validateRaci`; its English text is the same words).
  const reasonOf = (v: RaciViolation) =>
    t(`violations.${v.kind}`, {
      n: cells.filter((c) => c.activityId === v.activityId && isAccountableRole(c.role)).length,
    });
  const violationText = (v: RaciViolation) => {
    const a = activities.find((x) => x.id === v.activityId);
    return t("violation", { activity: a ? `${a.wbsCode} ${a.name}` : "", reason: reasonOf(v) });
  };

  const cycle = (activityId: string, stakeholderId: string) => {
    if (!canEdit) return;
    const next = nextRole(roleOf(cells, activityId, stakeholderId));
    setCells((c) => setRole(c, activityId, stakeholderId, next));
    autosave.schedule();
  };

  // Group the rows by workstream, keeping plan order.
  const groups: { id: string; name: string; rows: RaciActivityRow[] }[] = [];
  for (const a of activities) {
    const g = groups.at(-1);
    if (g && g.id === a.workstreamId) g.rows.push(a);
    else groups.push({ id: a.workstreamId, name: a.workstreamName, rows: [a] });
  }

  return (
    <div className="space-y-4">
      <GenerateBar
        projectId={projectId}
        task="raci"
        label={t("generate")}
        hasData={cells.length > 0}
        canEdit={canEdit}
        flush={autosave.flush}
      />
      <ul className="flex flex-wrap gap-2 text-xs" aria-label={t("legend")}>
        {(
          [
            "RESPONSIBLE",
            "ACCOUNTABLE",
            "ACCOUNTABLE_RESPONSIBLE",
            "CONSULTED",
            "INFORMED",
          ] as const
        ).map((r) => (
          <li key={r} className={`rounded border px-2 py-0.5 ${STYLE[r]}`}>
            {t("legendItem", { letter: RACI_LETTER[r], role: enumLabel(te, "raciRole", r) })}
          </li>
        ))}
      </ul>
      {violations.length > 0 ? (
        <div
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900"
        >
          <p className="font-medium">{t("problems", { n: violations.length })}</p>
          <ul className="mt-1 list-disc space-y-0.5 ps-5">
            {violations.slice(0, 5).map((v) => (
              <li key={`${v.activityId}-${v.kind}`}>{violationText(v)}</li>
            ))}
          </ul>
          {violations.length > 5 && (
            <p className="mt-1">{t("more", { n: violations.length - 5 })}</p>
          )}
        </div>
      ) : (
        cells.length > 0 && (
          <p role="status" className="text-sm text-emerald-800 dark:text-emerald-300">
            {t("allGood")}
          </p>
        )
      )}
      {activities.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("noActivities")}</p>
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-md border">
          <table className="w-full border-collapse text-sm" data-testid="raci-table">
            <thead className="bg-muted sticky top-0 z-10">
              <tr>
                <th
                  scope="col"
                  className="bg-muted sticky start-0 min-w-64 p-2 text-start font-medium"
                >
                  {t("activity")}
                </th>
                {stakeholders.map((s) => (
                  <th
                    key={s.id}
                    scope="col"
                    className="min-w-24 p-2 text-center font-medium"
                    title={s.roleTitle}
                  >
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.id + g.name}>
                  <tr>
                    <th
                      scope="rowgroup"
                      colSpan={stakeholders.length + 1}
                      className="bg-muted/50 p-2 text-start text-xs font-semibold tracking-wide uppercase"
                    >
                      {g.name || t("other")}
                    </th>
                  </tr>
                  {g.rows.map((a) => {
                    const problems = byActivity.get(a.id);
                    return (
                      <tr
                        key={a.id}
                        data-testid="raci-row"
                        data-invalid={problems ? "true" : undefined}
                        className={problems ? "bg-red-50" : undefined}
                      >
                        <th
                          scope="row"
                          className={`sticky start-0 p-2 text-start font-normal ${problems ? "bg-red-50" : "bg-background"}`}
                        >
                          <span className="text-muted-foreground me-2 tabular-nums">
                            {a.wbsCode}
                          </span>
                          {a.name}
                          {problems && (
                            <span className="mt-0.5 flex items-start gap-1 text-xs text-red-800 dark:text-red-300">
                              <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                              {problems.map(reasonOf).join(" ")}
                            </span>
                          )}
                        </th>
                        {stakeholders.map((s) => {
                          const role = roleOf(cells, a.id, s.id);
                          return (
                            <td key={s.id} className="p-1 text-center">
                              <button
                                type="button"
                                disabled={!canEdit}
                                onClick={() => cycle(a.id, s.id)}
                                aria-label={
                                  t("cell", {
                                    activity: `${a.wbsCode} ${a.name}`,
                                    who: s.name,
                                    role: role ? enumLabel(te, "raciRole", role) : t("noRole"),
                                  }) + (canEdit ? ". " + t("activate") : "")
                                }
                                className={`h-8 w-12 rounded border text-sm focus-visible:ring-2 focus-visible:ring-offset-1 ${
                                  role
                                    ? STYLE[role]
                                    : "border-dashed border-slate-300 text-transparent hover:border-slate-500"
                                }`}
                              >
                                {role ? RACI_LETTER[role] : "-"}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </Fragment>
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
