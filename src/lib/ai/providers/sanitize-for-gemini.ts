/**
 * Turns our JSON Schema (from Zod) into one Gemini's structured-output mode
 * accepts.
 *
 * Why: sending the full WBS schema (array bounds, string lengths, numeric
 * ranges, additionalProperties) made the Gemini API answer
 * `400 INVALID_ARGUMENT` with no further detail, so every WBS call failed.
 * Gemini constrains decoding with the schema and rejects schemas with too many
 * bounds; it does not need them to produce good JSON.
 *
 * What changes: validation-only keywords are removed from the schema that is
 * SENT. Each removed bound is kept as plain text in the field's `description`
 * so the model still sees the rule. Nothing is loosened where it matters: the
 * response is always re-validated against the original Zod schema
 * (`parseStructuredText`), so min/max, lengths and ranges are still enforced.
 *
 * Pure function; the input is never mutated.
 */

type Json = Record<string, unknown>;

/** Keywords that only restrict values. They are dropped from the request. */
const DROPPED = new Set([
  "$schema",
  "$id",
  "$comment",
  "additionalProperties",
  "unevaluatedProperties",
  "patternProperties",
  "propertyNames",
  "minItems",
  "maxItems",
  "uniqueItems",
  "contains",
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minProperties",
  "maxProperties",
  "default",
  "examples",
  "readOnly",
  "writeOnly",
  "deprecated",
]);

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** A short human-readable statement of the bounds on this node, or "". */
export function constraintHint(node: Json): string {
  const parts: string[] = [];
  const range = (lo: unknown, hi: unknown, unit: string) => {
    const has = (v: unknown) => typeof v === "number";
    if (has(lo) && has(hi))
      parts.push(lo === hi ? `exactly ${lo} ${unit}` : `${lo} to ${hi} ${unit}`);
    else if (has(lo)) parts.push(`at least ${lo} ${unit}`);
    else if (has(hi)) parts.push(`at most ${hi} ${unit}`);
  };
  range(node.minItems, node.maxItems, "items");
  range(node.minLength, node.maxLength, "characters");
  if (typeof node.minimum === "number" || typeof node.maximum === "number") {
    const lo = node.minimum;
    const hi = node.maximum;
    if (typeof lo === "number" && typeof hi === "number") parts.push(`value ${lo} to ${hi}`);
    else if (typeof lo === "number") parts.push(`value at least ${lo}`);
    else parts.push(`value at most ${hi}`);
  }
  // Only alongside other bounds: a bare integer is already conveyed by its type, and this keeps
  // the sanitizer idempotent (a second pass has no bounds left, so adds nothing).
  if (parts.length && node.type === "integer") parts.push("whole number");
  return parts.length ? `(${parts.join("; ")})` : "";
}

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (!isObj(node)) return node;

  const out: Json = {};
  for (const [key, value] of Object.entries(node)) {
    if (DROPPED.has(key)) continue;
    if (key === "properties" && isObj(value)) {
      // Keys here are field names, not keywords: never filter them.
      out.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]));
    } else if (key === "$defs" || key === "definitions") {
      if (isObj(value))
        out[key] = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]));
    } else if (key === "const") {
      out.enum = [value]; // `const` is not universally supported; a one-value enum is
    } else {
      out[key] = clean(value);
    }
  }

  const hint = constraintHint(node);
  if (hint) {
    const base = typeof out.description === "string" ? `${out.description} ` : "";
    out.description = `${base}${hint}`.trim();
  }
  return out;
}

export function sanitizeSchemaForGemini(schema: Json): Json {
  return clean(schema) as Json;
}

/** Every keyword in `schema` that the sanitizer removes (used by tests to prove none are left). */
export function findDroppedKeywords(schema: unknown, path = "$"): string[] {
  if (Array.isArray(schema))
    return schema.flatMap((v, i) => findDroppedKeywords(v, `${path}[${i}]`));
  if (!isObj(schema)) return [];
  const found: string[] = [];
  for (const [k, v] of Object.entries(schema)) {
    if (k === "properties" && isObj(v)) {
      for (const [name, sub] of Object.entries(v))
        found.push(...findDroppedKeywords(sub, `${path}.properties.${name}`));
    } else {
      if (DROPPED.has(k)) found.push(`${path}.${k}`);
      found.push(...findDroppedKeywords(v, `${path}.${k}`));
    }
  }
  return found;
}
