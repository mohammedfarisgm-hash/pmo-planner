import { z, type ZodType } from "zod";
import { AIValidationError } from "./errors";

/** Zod -> JSON Schema (draft-7, output shape). Strips `$schema` so providers don't choke on it. */
export function toJsonSchema(schema: ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: "draft-7", io: "output" }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

/** Pulls the first JSON object/array out of model text (handles code fences and chatter). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidates = [trimmed, fenced?.[1]?.trim()].filter((c): c is string => !!c);
  const first = trimmed.search(/[{[]/);
  const last = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      /* try next */
    }
  }
  throw new AIValidationError("Response was not valid JSON", text);
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 12)
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("; ");
}

/** Validates an already-parsed value against the schema. */
export function validateOutput<T>(schema: ZodType<T>, value: unknown, raw: string): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new AIValidationError(`Schema validation failed: ${formatIssues(r.error)}`, raw);
  }
  return r.data;
}

export function parseStructuredText<T>(schema: ZodType<T>, text: string): T {
  return validateOutput(schema, extractJson(text), text);
}

/** System-prompt addendum for providers/models without native structured output. */
export function jsonPromptSuffix(jsonSchema: Record<string, unknown>): string {
  return [
    "",
    "OUTPUT FORMAT: Respond with a single JSON value only, no prose and no code fences.",
    "It must validate against this JSON Schema:",
    JSON.stringify(jsonSchema),
  ].join("\n");
}

/** Messages to append so the model can correct a failed answer. */
export function correctionMessages(raw: string, error: string) {
  return [
    { role: "assistant" as const, content: raw.slice(0, 20_000) },
    {
      role: "user" as const,
      content: `Your previous answer was rejected: ${error}\nReturn the corrected JSON only.`,
    },
  ];
}
