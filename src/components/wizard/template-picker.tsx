"use client";

import { useEffect, useState } from "react";
import { previewTemplateAction } from "@/app/(app)/projects/wizard-actions";
import type { TemplatePreview, TemplateSummary } from "@/lib/templates/view";
import { PROJECT_TYPE_LABELS, isProjectType } from "@/lib/plan/project-types";

/** What the picker needs of a template (no content). */
export type PickerTemplate = Pick<
  TemplateSummary,
  "ref" | "name" | "projectType" | "kind" | "counts" | "usageCount" | "ownerName" | "isMine"
>;

const GROUPS: { kind: PickerTemplate["kind"]; label: string }[] = [
  { kind: "PRIVATE", label: "My templates" },
  { kind: "ORG_SHARED", label: "Shared with the organization" },
  { kind: "BUILT_IN", label: "Built-in templates" },
];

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
          : { ref: value, preview: null, error: r.error ?? "This template cannot be shown." }
      );
    });
    return () => {
      live = false;
    };
  }, [value]);

  return (
    <section
      className="space-y-3 rounded-md border p-4"
      aria-labelledby="template-picker-h"
      data-testid="template-picker"
    >
      <h2 id="template-picker-h" className="font-medium">
        Start from a template (optional)
      </h2>
      <p className="text-muted-foreground max-w-prose text-sm">
        A template fills in the work, durations, links, roles, RACI, risks and communication plan.
        It brings no dates and no names: the schedule is calculated again for your start date,
        calendar and event dates.
      </p>
      <label className="grid gap-1 text-sm">
        Template
        <select
          className="w-full rounded-md border bg-transparent px-3 py-2 text-sm"
          value={value}
          onChange={(e) => {
            const t = templates.find((x) => x.ref === e.target.value);
            onChange(e.target.value, t ? t.projectType : null);
          }}
          data-testid="template-select"
        >
          <option value="">No template: build the plan from my description</option>
          {GROUPS.map((g) => {
            const list = templates.filter((t) => t.kind === g.kind);
            return list.length === 0 ? null : (
              <optgroup key={g.kind} label={g.label}>
                {list.map((t) => (
                  <option key={t.ref} value={t.ref}>
                    {t.name}
                    {g.kind !== "BUILT_IN" && t.projectType
                      ? ` (${PROJECT_TYPE_LABELS[isProjectType(t.projectType) ? t.projectType : "CUSTOM"]})`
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
            {chosen.counts.activities} activities, {chosen.counts.gates} gates
            {chosen.counts.eventDays > 0 &&
              `, ${chosen.counts.eventDays} event ${chosen.counts.eventDays === 1 ? "day" : "days"}`}
            {chosen.counts.stakeholders > 0 && `, ${chosen.counts.stakeholders} stakeholder roles`}
            {chosen.counts.risks > 0 && `, ${chosen.counts.risks} risks`}
            {chosen.ownerName && !chosen.isMine ? ` · by ${chosen.ownerName}` : ""}
          </p>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {preview && (
            <ul
              className="max-h-56 space-y-1 overflow-auto rounded border p-2"
              aria-label="Template contents"
            >
              {preview.workstreams.map((w) => (
                <li key={w.name}>
                  <span className="font-medium">{w.name}</span>
                  <span className="text-muted-foreground"> ({w.activities.length} activities)</span>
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
              Adapt the template to my description with AI
              <span className="text-muted-foreground block text-xs">
                It may rename work, change durations, and remove or add work. Standard PMBOK items,
                gates and the event days are never changed, and it never sets a date. Without an AI
                provider the template is used as it is.
              </span>
            </span>
          </label>
        </div>
      )}
    </section>
  );
}
