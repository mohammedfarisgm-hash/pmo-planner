"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { enumLabel } from "@/i18n/enum-label";
import { previewTemplateAction } from "@/app/(app)/projects/wizard-actions";
import type { TemplatePreview, TemplateSummary } from "@/lib/templates/view";
import { isProjectType } from "@/lib/plan/project-types";

/** What the picker needs of a template (no content). */
export type PickerTemplate = Pick<
  TemplateSummary,
  "ref" | "name" | "projectType" | "kind" | "counts" | "usageCount" | "ownerName" | "isMine"
>;

/** The groups of the list, in order; their titles are `wizard.templatePicker.groups`. */
const GROUPS: PickerTemplate["kind"][] = ["PRIVATE", "ORG_SHARED", "BUILT_IN"];

/**
 * "Start from template" on Step 1: choose a template, see what it contains, and say whether the AI should adapt it to the
 * description. Nothing is applied here: the choice goes with the "Next" button, and the server applies the template.
 */
export function TemplatePicker({
  templates,
  value,
  onChange,
  tailor,
  onTailor,
}: {
  templates: PickerTemplate[];
  value: string;
  onChange: (ref: string, projectType: string | null) => void;
  tailor: boolean;
  onTailor: (v: boolean) => void;
}) {
  const t = useTranslations("wizard.templatePicker");
  const te = useTranslations("enums");
  // What the server said about the chosen template; used only while it is still the chosen one.
  const [fetched, setFetched] = useState<{
    ref: string;
    preview: TemplatePreview | null;
    error: string | null;
  } | null>(null);
  const chosen = templates.find((t) => t.ref === value) ?? null;
  const shown = fetched && fetched.ref === value ? fetched : null;
  const preview = shown?.preview ?? null;
  const error = shown?.error ?? null;

  useEffect(() => {
    if (!value) return;
    let live = true;
    void previewTemplateAction(value).then((r) => {
      if (!live) return;
      setFetched(
        r.ok && r.data
          ? { ref: value, preview: r.data.preview, error: null }
          : { ref: value, preview: null, error: r.error ?? t("cannotShow") }
      );
    });
    return () => {
      live = false;
    };
  }, [value, t]);

  return (
    <section
      className="space-y-3 rounded-md border p-4"
      aria-labelledby="template-picker-h"
      data-testid="template-picker"
    >
      <h2 id="template-picker-h" className="font-medium">
        {t("title")}
      </h2>
      <p className="text-muted-foreground max-w-prose text-sm">{t("intro")}</p>
      <label className="grid gap-1 text-sm">
        {t("label")}
        <select
          className="w-full rounded-md border bg-transparent px-3 py-2 text-sm"
          value={value}
          onChange={(e) => {
            const picked = templates.find((x) => x.ref === e.target.value);
            onChange(e.target.value, picked ? picked.projectType : null);
          }}
          data-testid="template-select"
        >
          <option value="">{t("none")}</option>
          {GROUPS.map((kind) => {
            const list = templates.filter((x) => x.kind === kind);
            return list.length === 0 ? null : (
              <optgroup key={kind} label={t(`groups.${kind}`)}>
                {list.map((x) => (
                  <option key={x.ref} value={x.ref}>
                    {/* A built-in template is named after its project type: say it in the person's language. */}
                    {kind === "BUILT_IN" && isProjectType(x.projectType)
                      ? enumLabel(te, "projectType", x.projectType)
                      : x.name}
                    {kind !== "BUILT_IN" && x.projectType
                      ? ` (${enumLabel(te, "projectType", isProjectType(x.projectType) ? x.projectType : "CUSTOM")})`
                      : ""}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
      </label>

      {chosen && (
        <div className="space-y-2 text-sm" data-testid="template-picker-preview">
          <p className="text-muted-foreground">
            {t("countsMain", {
              activities: chosen.counts.activities,
              gates: chosen.counts.gates,
            })}
            {chosen.counts.eventDays > 0 && t("countsEventDays", { n: chosen.counts.eventDays })}
            {chosen.counts.stakeholders > 0 &&
              t("countsStakeholders", { n: chosen.counts.stakeholders })}
            {chosen.counts.risks > 0 && t("countsRisks", { n: chosen.counts.risks })}
            {chosen.ownerName && !chosen.isMine ? t("by", { name: chosen.ownerName }) : ""}
          </p>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {preview && (
            <ul
              className="max-h-56 space-y-1 overflow-auto rounded border p-2"
              aria-label={t("contents")}
            >
              {preview.workstreams.map((w) => (
                <li key={w.name}>
                  <span className="font-medium">{w.name}</span>
                  <span className="text-muted-foreground">
                    {t("workstreamActivities", { n: w.activities.length })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={tailor}
              onChange={(e) => onTailor(e.target.checked)}
              data-testid="template-tailor"
            />
            <span>
              {t("tailor")}
              <span className="text-muted-foreground block text-xs">{t("tailorHelp")}</span>
            </span>
          </label>
        </div>
      )}
    </section>
  );
}
