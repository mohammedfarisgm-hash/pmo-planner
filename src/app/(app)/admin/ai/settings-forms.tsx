"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  removePricingAction,
  saveChainAction,
  savePricingAction,
  saveRoutingAction,
  type AIActionState,
} from "./actions";

interface Opt {
  id: string;
  label: string;
}

function Status({ s }: { s: AIActionState }) {
  if (!s.message) return null;
  return (
    <span
      role="status"
      className={s.ok ? "text-sm text-green-700 dark:text-green-400" : "text-destructive text-sm"}
    >
      {s.message}
    </span>
  );
}

function ProviderSelect({
  name,
  options,
  value,
  label,
}: {
  name: string;
  options: Opt[];
  value?: string;
  label: string;
}) {
  return (
    <label className="grid gap-1 text-sm">
      <span>{label}</span>
      <select name={name} defaultValue={value ?? ""} className="rounded border px-2 py-2">
        <option value="">None</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ChainForm({
  options,
  defaultProvider,
  fallbacks,
  allowPmOverride,
}: {
  options: Opt[];
  defaultProvider?: string;
  fallbacks: string[];
  allowPmOverride: boolean;
}) {
  const [state, action, pending] = useActionState<AIActionState, FormData>(saveChainAction, {});
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <ProviderSelect
          name="defaultProvider"
          label="Default provider"
          options={options}
          value={defaultProvider}
        />
        <ProviderSelect
          name="fallback1"
          label="Fallback 1"
          options={options}
          value={fallbacks[0]}
        />
        <ProviderSelect
          name="fallback2"
          label="Fallback 2"
          options={options}
          value={fallbacks[1]}
        />
        <ProviderSelect
          name="fallback3"
          label="Fallback 3"
          options={options}
          value={fallbacks[2]}
        />
      </div>
      <p className="text-muted-foreground text-sm">
        If the default fails or times out, the next provider is tried, then the built-in template.
        The default model is the one set on each provider above.
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="allowPmOverride" defaultChecked={allowPmOverride} />
        Let Project Managers choose a provider/model for a single generation
      </label>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Save order"}
        </Button>
        <Status s={state} />
      </div>
    </form>
  );
}

export function RoutingForm({
  capability,
  label,
  options,
  current,
}: {
  capability: string;
  label: string;
  options: Opt[];
  current: { providerId: string; modelId: string | null }[];
}) {
  const [state, action, pending] = useActionState<AIActionState, FormData>(saveRoutingAction, {});
  return (
    <form
      action={action}
      className="grid items-end gap-2 border-t py-3 sm:grid-cols-[180px_repeat(3,1fr)_auto]"
    >
      <input type="hidden" name="capability" value={capability} />
      <span className="text-sm font-medium">{label}</span>
      {[1, 2, 3].map((i) => (
        <div key={i} className="grid gap-1">
          <select
            name={`provider${i}`}
            defaultValue={current[i - 1]?.providerId ?? ""}
            className="rounded border px-2 py-2 text-sm"
            aria-label={`${label} provider ${i}`}
          >
            <option value="">{i === 1 ? "Use org default" : "None"}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          <Input
            name={`model${i}`}
            defaultValue={current[i - 1]?.modelId ?? ""}
            placeholder="Model (blank = provider default)"
            aria-label={`${label} model ${i}`}
          />
        </div>
      ))}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          Save
        </Button>
        <Status s={state} />
      </div>
    </form>
  );
}

export function PricingForm({ options }: { options: Opt[] }) {
  const [state, action, pending] = useActionState<AIActionState, FormData>(savePricingAction, {});
  return (
    <form action={action} className="grid items-end gap-2 sm:grid-cols-5">
      <select
        name="providerId"
        className="rounded border px-2 py-2 text-sm"
        aria-label="Provider"
        required
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <Input name="modelId" placeholder="Model ID" aria-label="Model ID" required />
      <Input
        name="inputCostPerM"
        type="number"
        step="any"
        min="0"
        placeholder="Input $ / 1M tokens"
        aria-label="Input cost per million tokens"
        required
      />
      <Input
        name="outputCostPerM"
        type="number"
        step="any"
        min="0"
        placeholder="Output $ / 1M tokens"
        aria-label="Output cost per million tokens"
        required
      />
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={pending}>
          Save price
        </Button>
        <Status s={state} />
      </div>
    </form>
  );
}

export function PricingRow({
  id,
  label,
  input,
  output,
}: {
  id: string;
  label: string;
  input: number;
  output: number;
}) {
  return (
    <tr className="border-t">
      <td className="py-2">{label}</td>
      <td>${input}</td>
      <td>${output}</td>
      <td>
        <form action={removePricingAction}>
          <input type="hidden" name="id" value={id} />
          <Button type="submit" size="sm" variant="outline">
            Remove
          </Button>
        </form>
      </td>
    </tr>
  );
}
