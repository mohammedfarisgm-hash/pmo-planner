"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import type { FormState } from "./actions";

interface FieldDef {
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
}

export function AuthForm({
  action,
  fields,
  submitLabel,
  hidden,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  fields: FieldDef[];
  submitLabel: string;
  hidden?: Record<string, string>;
}) {
  const t = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="w-full max-w-sm space-y-4">
      <FieldGroup>
        {fields.map((f) => (
          <Field key={f.name}>
            <FieldLabel htmlFor={f.name}>{f.label}</FieldLabel>
            <Input
              id={f.name}
              name={f.name}
              type={f.type ?? "text"}
              autoComplete={f.autoComplete}
              required
            />
          </Field>
        ))}
        {Object.entries(hidden ?? {}).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <FieldError>{state.error}</FieldError>
      </FieldGroup>
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? t("pleaseWait") : submitLabel}
      </Button>
    </form>
  );
}
