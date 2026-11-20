"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CONFIRM_FIELD, CONFIRM_VALUE } from "@/lib/confirm";

/**
 * A removal in two steps: the first button only asks ("Remove Ollama? ..." with a Yes and a Cancel); the Yes button submits
 * the form to `formAction` with `confirmed=yes` (`src/lib/confirm.ts`). Nothing is removed by one click, and the server
 * action checks the field too, so a request that skipped the question removes nothing.
 *
 * The confirmation travels in a hidden field that exists only while the question is shown, NOT as the Yes button's own
 * name and value: React gives a button that carries a server action a name of its own (the action's id), so a name set on
 * that button is never sent (found by the browser tests of slice B2: "Yes" removed nothing).
 */
export function ConfirmSubmit({
  label,
  ariaLabel,
  question,
  yes,
  cancel,
  formAction,
  size = "default",
  testId,
}: {
  label: string;
  ariaLabel?: string;
  question: string;
  yes: string;
  cancel: string;
  formAction: (formData: FormData) => void | Promise<void>;
  size?: "default" | "sm";
  testId?: string;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <Button
        type="button"
        size={size}
        variant="ghost"
        aria-label={ariaLabel}
        onClick={() => setAsking(true)}
        data-testid={testId}
      >
        {label}
      </Button>
    );
  return (
    <span
      role="group"
      aria-label={question}
      className="flex flex-wrap items-center gap-2 text-sm"
      data-testid={testId && `${testId}-confirm`}
    >
      <span>{question}</span>
      <input type="hidden" name={CONFIRM_FIELD} value={CONFIRM_VALUE} />
      <Button type="submit" size={size} variant="destructive" formAction={formAction}>
        {yes}
      </Button>
      <Button type="button" size={size} variant="outline" onClick={() => setAsking(false)}>
        {cancel}
      </Button>
    </span>
  );
}
