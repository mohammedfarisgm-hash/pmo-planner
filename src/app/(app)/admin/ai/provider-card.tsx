"use client";

import { useActionState, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import type { ProviderConfigView } from "@/server/ai-admin";
import {
  loadModelsAction,
  removeProviderAction,
  saveProviderAction,
  testConnectionAction,
  type AIActionState,
} from "./actions";

const LABELS: Record<string, string> = {
  ANTHROPIC: "Anthropic (Claude)",
  OPENAI: "OpenAI",
  GEMINI: "Google Gemini",
  AZURE_OPENAI: "Azure OpenAI",
  BEDROCK: "AWS Bedrock",
  OPENROUTER: "OpenRouter",
  OLLAMA: "Ollama / OpenAI-compatible",
};

/** Which connection fields each provider needs. */
const SHAPE: Record<
  string,
  {
    key?: boolean;
    aws?: boolean;
    baseUrl?: "required" | "optional";
    endpoint?: boolean;
    region?: boolean;
    deployment?: boolean;
    apiVersion?: boolean;
  }
> = {
  ANTHROPIC: { key: true, baseUrl: "optional" },
  OPENAI: { key: true, baseUrl: "optional" },
  GEMINI: { key: true, baseUrl: "optional" },
  AZURE_OPENAI: { key: true, endpoint: true, deployment: true, apiVersion: true },
  BEDROCK: { aws: true, region: true },
  OPENROUTER: { key: true, baseUrl: "optional" },
  OLLAMA: { key: true, baseUrl: "required" },
};

export function ProviderCard({ view }: { view: ProviderConfigView }) {
  const shape = SHAPE[view.providerId] ?? {};
  const [saveState, saveAction, saving] = useActionState<AIActionState, FormData>(
    saveProviderAction,
    {}
  );
  const [testState, testAction, testing] = useActionState<AIActionState, FormData>(
    testConnectionAction,
    {}
  );
  const [model, setModel] = useState(view.defaultModel ?? "");
  const [models, setModels] = useState<{ id: string; name?: string }[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();
  const listId = `models-${view.providerId}`;

  return (
    <details
      className="rounded-md border p-4"
      open={view.configured && !view.enabled ? false : undefined}
    >
      <summary className="flex cursor-pointer items-center justify-between gap-3">
        <span className="font-medium">{LABELS[view.providerId]}</span>
        <span className="flex items-center gap-2">
          {view.isOrgDefault && <Badge>Default</Badge>}
          {view.chainOrder != null && <Badge variant="outline">Fallback #{view.chainOrder}</Badge>}
          <Badge variant={view.enabled ? "secondary" : "outline"}>
            {view.enabled ? "Enabled" : view.configured ? "Disabled" : "Not configured"}
          </Badge>
        </span>
      </summary>

      <form action={saveAction} className="mt-4 space-y-4">
        <input type="hidden" name="providerId" value={view.providerId} />
        <FieldGroup>
          <Field orientation="horizontal">
            <input
              id={`en-${view.providerId}`}
              type="checkbox"
              name="enabled"
              defaultChecked={view.enabled}
            />
            <FieldLabel htmlFor={`en-${view.providerId}`}>Enabled</FieldLabel>
          </Field>

          {shape.key && (
            <Field>
              <FieldLabel htmlFor={`key-${view.providerId}`}>API key</FieldLabel>
              <Input
                id={`key-${view.providerId}`}
                name="apiKey"
                type="password"
                autoComplete="off"
                placeholder={
                  view.hasCredentials
                    ? `Saved: ${view.credentialHint ?? "••••"} (leave blank to keep)`
                    : view.providerId === "OLLAMA"
                      ? "Optional"
                      : "Paste key"
                }
              />
              <FieldDescription>
                Stored encrypted. It is never shown again after saving.
              </FieldDescription>
            </Field>
          )}
          {shape.aws && (
            <>
              <Field>
                <FieldLabel htmlFor="akid">Access key ID</FieldLabel>
                <Input
                  id="akid"
                  name="accessKeyId"
                  type="password"
                  autoComplete="off"
                  placeholder={
                    view.hasCredentials
                      ? `Saved: ${view.credentialHint ?? "••••"} (leave blank to keep)`
                      : "Leave empty to use the server's IAM role"
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="sak">Secret access key</FieldLabel>
                <Input
                  id="sak"
                  name="secretAccessKey"
                  type="password"
                  autoComplete="off"
                  placeholder={view.hasCredentials ? "Saved (leave blank to keep)" : ""}
                />
              </Field>
            </>
          )}
          {shape.baseUrl && (
            <Field>
              <FieldLabel htmlFor={`url-${view.providerId}`}>
                Base URL {shape.baseUrl === "optional" && "(optional)"}
              </FieldLabel>
              <Input
                id={`url-${view.providerId}`}
                name="baseUrl"
                defaultValue={view.baseUrl ?? ""}
                placeholder={
                  view.providerId === "OLLAMA" ? "http://localhost:11434" : "Default endpoint"
                }
                required={shape.baseUrl === "required"}
              />
            </Field>
          )}
          {shape.endpoint && (
            <Field>
              <FieldLabel htmlFor="endpoint">Endpoint</FieldLabel>
              <Input
                id="endpoint"
                name="endpoint"
                defaultValue={view.endpoint ?? ""}
                placeholder="https://your-resource.openai.azure.com"
                required
              />
            </Field>
          )}
          {shape.deployment && (
            <Field>
              <FieldLabel htmlFor="deployment">Deployment name</FieldLabel>
              <Input
                id="deployment"
                name="deployment"
                defaultValue={view.deployment ?? ""}
                required
              />
            </Field>
          )}
          {shape.apiVersion && (
            <Field>
              <FieldLabel htmlFor="apiver">API version</FieldLabel>
              <Input id="apiver" name="apiVersion" defaultValue={view.apiVersion ?? ""} />
            </Field>
          )}
          {shape.region && (
            <Field>
              <FieldLabel htmlFor="region">AWS region</FieldLabel>
              <Input
                id="region"
                name="region"
                defaultValue={view.region ?? ""}
                placeholder="e.g. eu-central-1"
                required
              />
            </Field>
          )}

          <Field>
            <FieldLabel htmlFor={`model-${view.providerId}`}>Default model</FieldLabel>
            <div className="flex gap-2">
              <Input
                id={`model-${view.providerId}`}
                name="defaultModel"
                list={listId}
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="Pick from the list or type any model ID"
              />
              <Button
                type="button"
                variant="outline"
                disabled={loading || !view.configured}
                onClick={() =>
                  startLoad(async () => {
                    const r = await loadModelsAction(view.providerId);
                    setModels(r.models);
                    setModelsError(r.error);
                  })
                }
              >
                {loading ? "Loading..." : "Load models"}
              </Button>
            </div>
            <datalist id={listId}>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name ?? m.id}
                </option>
              ))}
            </datalist>
            <FieldDescription>
              {!view.configured
                ? "Save the provider first, then load its live model list."
                : modelsError
                  ? `Could not load models: ${modelsError}. You can still type a model ID.`
                  : models.length
                    ? `${models.length} models available. Any other model ID can be typed.`
                    : "Click Load models to fetch the provider's list, or type a model ID."}
            </FieldDescription>
          </Field>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor={`t-${view.providerId}`}>Temperature</FieldLabel>
              <Input
                id={`t-${view.providerId}`}
                name="temperature"
                type="number"
                step="0.1"
                min="0"
                max="2"
                defaultValue={view.temperature ?? ""}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`mt-${view.providerId}`}>Max tokens</FieldLabel>
              <Input
                id={`mt-${view.providerId}`}
                name="maxTokens"
                type="number"
                min="1"
                defaultValue={view.maxTokens ?? ""}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`to-${view.providerId}`}>Timeout (ms)</FieldLabel>
              <Input
                id={`to-${view.providerId}`}
                name="timeoutMs"
                type="number"
                min="1000"
                defaultValue={view.timeoutMs ?? 60000}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`cap-${view.providerId}`}>Monthly cap (USD)</FieldLabel>
              <Input
                id={`cap-${view.providerId}`}
                name="monthlyCapUsd"
                type="number"
                step="0.01"
                min="0"
                defaultValue={view.monthlyCapUsd ?? ""}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`tcap-${view.providerId}`}>Monthly cap (tokens)</FieldLabel>
              <Input
                id={`tcap-${view.providerId}`}
                name="monthlyTokenCap"
                type="number"
                min="0"
                defaultValue={view.monthlyTokenCap ?? ""}
              />
            </Field>
          </div>
        </FieldGroup>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={saving}>
            {saving ? "Saving..." : "Save"}
          </Button>
          <Button
            type="submit"
            variant="outline"
            formAction={testAction}
            disabled={testing || !view.configured}
          >
            {testing ? "Testing..." : "Test connection"}
          </Button>
          {view.configured && (
            <Button type="submit" variant="destructive" formAction={removeProviderAction}>
              Remove
            </Button>
          )}
          {saveState.message && (
            <span
              role="status"
              className={
                saveState.ok
                  ? "text-sm text-green-700 dark:text-green-400"
                  : "text-destructive text-sm"
              }
            >
              {saveState.message}
            </span>
          )}
          {testState.message && (
            <span
              role="status"
              className={
                testState.ok
                  ? "text-sm text-green-700 dark:text-green-400"
                  : "text-destructive text-sm"
              }
            >
              {testState.message}
            </span>
          )}
        </div>
      </form>
    </details>
  );
}
