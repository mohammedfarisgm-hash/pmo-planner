"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  CURRENCIES,
  PM_POSITIONS,
  PROJECT_SCALE_LABELS,
  PROJECT_SCALES,
  PROJECT_TYPE_LABELS,
  PROJECT_TYPES,
  isProjectType,
  type ProjectScaleName,
  type ProjectType,
} from "@/lib/plan/project-types";
import {
  createProjectAction,
  goToStepAction,
  saveIntakeAction,
} from "@/app/(app)/projects/wizard-actions";
import type { IntakeInput } from "@/server/wizard";
import { useAutosave } from "./use-generate";
import { WizardShell } from "./wizard-shell";
import { TemplatePicker, type PickerTemplate } from "./template-picker";

export interface IntakeValues {
  name: string;
  description: string;
  type: ProjectType;
  customType: string;
  departmentUnit: string;
  budgetAmount: string;
  currency: string;
  scale: ProjectScaleName;
  teamSize: string;
  constraints: string;
  deliverables: string;
  pmPosition: (typeof PM_POSITIONS)[number];
}

const select = "w-full rounded-md border bg-transparent px-3 py-2 text-sm";

function toPayload(v: IntakeValues): IntakeInput {
  return {
    name: v.name,
    description: v.description,
    type: v.type,
    customType: v.type === "CUSTOM" ? v.customType.trim() || null : null,
    departmentUnit: v.departmentUnit.trim() || null,
    budgetAmount: v.budgetAmount.trim() === "" ? null : Number(v.budgetAmount),
    currency: v.currency,
    scale: v.scale,
    teamSize: v.teamSize.trim() === "" ? null : Number(v.teamSize),
    constraints: v.constraints.trim() || null,
    deliverables: v.deliverables.trim() || null,
    pmPosition: v.pmPosition,
  };
}

export function IntakeForm({
  projectId,
  initial,
  reached,
  canEdit,
  defaultCurrency,
  templates = [],
  initialTemplate = "",
}: {
  projectId: string | null;
  initial: IntakeValues;
  reached: number;
  canEdit: boolean;
  defaultCurrency: string;
  /** Templates the person may start from (only offered while the project does not exist yet). */
  templates?: PickerTemplate[];
  initialTemplate?: string;
}) {
  const router = useRouter();
  const [v, setV] = useState<IntakeValues>({
    ...initial,
    currency: initial.currency || defaultCurrency,
  });
  const [error, setError] = useState<string | null>(null);
  const [template, setTemplate] = useState(
    templates.some((t) => t.ref === initialTemplate) ? initialTemplate : ""
  );
  const [tailor, setTailor] = useState(false);
  const [pending, startTransition] = useTransition();
  const [pid, setPid] = useState<string | null>(projectId);
  const idRef = useRef<string | null>(projectId);
  const latest = useRef(v);
  useEffect(() => {
    latest.current = v;
  });

  // Autosave only runs once the project exists (it is created on the first valid "Next").
  const autosave = useAutosave(async () => {
    if (!idRef.current) return;
    const r = await saveIntakeAction(idRef.current, toPayload(latest.current));
    if (!r.ok) throw new Error(r.error ?? "Could not save");
  });

  const set = <K extends keyof IntakeValues>(k: K, val: IntakeValues[K]) => {
    setV((prev) => ({ ...prev, [k]: val }));
    if (idRef.current && canEdit) autosave.schedule();
  };

  const next = () => {
    setError(null);
    startTransition(async () => {
      if (!idRef.current) {
        const r = await createProjectAction(
          toPayload(v),
          template ? { ref: template, tailor } : null
        );
        if (!r.ok || !r.data) return setError(r.error ?? "Could not create the project");
        idRef.current = r.data.projectId;
        setPid(r.data.projectId);
        // A template fills the plan, so the person goes straight to the work breakdown (Step 3).
        if (r.data.step !== 2)
          return router.push(`/projects/${r.data.projectId}/wizard/${r.data.step}`);
      } else {
        try {
          await autosave.flush();
        } catch {
          return setError("Could not save your changes. Please try again.");
        }
      }
      const s = await goToStepAction(idRef.current!, 2);
      if (!s.ok) return setError(s.error ?? "Could not continue");
      router.push(`/projects/${idRef.current}/wizard/2`);
    });
  };

  const statusText = !pid
    ? "Draft is saved when you continue"
    : autosave.status === "saving"
      ? "Saving..."
      : autosave.status === "saved"
        ? "Draft saved"
        : autosave.status === "error"
          ? `Not saved: ${autosave.error}`
          : "";

  return (
    <WizardShell projectId={pid} step={1} reached={reached} saveSlot={statusText}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
        className="max-w-3xl space-y-6"
      >
        {!pid && templates.length > 0 && (
          <TemplatePicker
            templates={templates}
            value={template}
            tailor={tailor}
            onTailor={setTailor}
            onChange={(ref, type) => {
              setTemplate(ref);
              if (!ref) setTailor(false);
              if (type && isProjectType(type)) setV((prev) => ({ ...prev, type }));
            }}
          />
        )}
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="name">Project or event name</FieldLabel>
            <Input
              id="name"
              value={v.name}
              onChange={(e) => set("name", e.target.value)}
              required
              maxLength={200}
              disabled={!canEdit}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="description">What do you want to achieve?</FieldLabel>
            <Textarea
              id="description"
              rows={5}
              value={v.description}
              onChange={(e) => set("description", e.target.value)}
              required
              minLength={10}
              disabled={!canEdit}
              placeholder="Describe the goal, audience, and anything important. A paragraph is plenty."
            />
            <FieldDescription>
              The more specific you are, the better the plan will fit.
            </FieldDescription>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="type">Project type</FieldLabel>
              <select
                id="type"
                className={select}
                value={v.type}
                onChange={(e) => set("type", e.target.value as ProjectType)}
                disabled={!canEdit}
              >
                {PROJECT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {PROJECT_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </Field>
            {v.type === "CUSTOM" && (
              <Field>
                <FieldLabel htmlFor="customType">Describe the type</FieldLabel>
                <Input
                  id="customType"
                  value={v.customType}
                  onChange={(e) => set("customType", e.target.value)}
                  maxLength={120}
                  disabled={!canEdit}
                />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="departmentUnit">Department / business unit</FieldLabel>
              <Input
                id="departmentUnit"
                value={v.departmentUnit}
                onChange={(e) => set("departmentUnit", e.target.value)}
                maxLength={160}
                disabled={!canEdit}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="scale">Scale</FieldLabel>
              <select
                id="scale"
                className={select}
                value={v.scale}
                onChange={(e) => set("scale", e.target.value as ProjectScaleName)}
                disabled={!canEdit}
              >
                {PROJECT_SCALES.map((s) => (
                  <option key={s} value={s}>
                    {PROJECT_SCALE_LABELS[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel htmlFor="teamSize">Team size</FieldLabel>
              <Input
                id="teamSize"
                type="number"
                min={1}
                value={v.teamSize}
                onChange={(e) => set("teamSize", e.target.value)}
                disabled={!canEdit}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="budgetAmount">Estimated budget</FieldLabel>
              <Input
                id="budgetAmount"
                type="number"
                min={0}
                step="any"
                value={v.budgetAmount}
                onChange={(e) => set("budgetAmount", e.target.value)}
                disabled={!canEdit}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="currency">Currency</FieldLabel>
              <select
                id="currency"
                className={select}
                value={v.currency}
                onChange={(e) => set("currency", e.target.value)}
                disabled={!canEdit}
              >
                {[...new Set([defaultCurrency, ...CURRENCIES])].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel htmlFor="pmPosition">Your position</FieldLabel>
              <select
                id="pmPosition"
                className={select}
                value={v.pmPosition}
                onChange={(e) => set("pmPosition", e.target.value as IntakeValues["pmPosition"])}
                disabled={!canEdit}
              >
                {PM_POSITIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="constraints">Key constraints</FieldLabel>
            <Textarea
              id="constraints"
              rows={3}
              value={v.constraints}
              onChange={(e) => set("constraints", e.target.value)}
              disabled={!canEdit}
              placeholder="Deadlines, budget limits, regulations, dependencies on other teams..."
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="deliverables">Known deliverables</FieldLabel>
            <Textarea
              id="deliverables"
              rows={3}
              value={v.deliverables}
              onChange={(e) => set("deliverables", e.target.value)}
              disabled={!canEdit}
              placeholder="What must exist at the end?"
            />
          </Field>
          <FieldError>{error}</FieldError>
        </FieldGroup>

        <div className="flex justify-end gap-3">
          <Button type="submit" disabled={pending || !canEdit}>
            {pending
              ? template
                ? "Starting from the template..."
                : "Saving..."
              : template
                ? "Next: review the work breakdown"
                : "Next: clarifying questions"}
          </Button>
        </div>
      </form>
    </WizardShell>
  );
}
