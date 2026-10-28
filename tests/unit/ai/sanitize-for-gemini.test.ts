import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodType } from "zod";
import * as wizardSchemas from "@/lib/ai/schema/wizard";
import { toJsonSchema } from "@/lib/ai/json";
import { AIValidationError } from "@/lib/ai/errors";
import { createProvider } from "@/lib/ai/providers";
import {
  constraintHint,
  findDroppedKeywords,
  sanitizeSchemaForGemini,
} from "@/lib/ai/providers/sanitize-for-gemini";
import { newState, startFakeAI } from "../../helpers/fake-ai-server";

/**
 * Every Zod schema exported from src/lib/ai/schema/ is covered automatically:
 * today the wizard ones (clarifying questions, WBS, section activities). The
 * stakeholder, RACI and risk schemas do not exist yet (Phases 4 and 6); when
 * they are added to that folder they join this suite with no edits.
 */
const REAL_SCHEMAS = (Object.entries(wizardSchemas) as [string, unknown][]).filter(
  (e): e is [string, ZodType] => e[1] instanceof ZodType
);

type Json = Record<string, unknown>;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** Names of every property and every `required` list in a schema, by path. */
function shape(node: unknown, path = "$", out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((v, i) => shape(v, `${path}[${i}]`, out));
  else if (node && typeof node === "object") {
    const o = node as Json;
    if (o.properties && typeof o.properties === "object")
      for (const k of Object.keys(o.properties as Json)) out.push(`${path}.properties.${k}`);
    if (Array.isArray(o.required)) out.push(`${path}.required=${[...o.required].sort().join(",")}`);
    if (typeof o.type === "string") out.push(`${path}:type=${o.type}`);
    if (Array.isArray(o.enum)) out.push(`${path}:enum=${o.enum.join("|")}`);
    for (const [k, v] of Object.entries(o)) shape(v, `${path}.${k}`, out);
  }
  return out;
}

describe("sanitizeSchemaForGemini: the real capability schemas", () => {
  it("covers at least the three wizard schemas", () => {
    expect(REAL_SCHEMAS.map(([n]) => n)).toEqual(
      expect.arrayContaining([
        "clarifyingQuestionsSchema",
        "generateWbsSchema",
        "sectionActivitiesSchema",
      ])
    );
  });

  describe.each(REAL_SCHEMAS)("%s", (_name, zodSchema) => {
    const original = toJsonSchema(zodSchema) as Json;

    it("leaves no validation-only keyword in the schema that is sent", () => {
      expect(findDroppedKeywords(sanitizeSchemaForGemini(original))).toEqual([]);
    });
    it("the originals really did contain such keywords (the test is not vacuous)", () => {
      expect(findDroppedKeywords(original).length).toBeGreaterThan(0);
    });
    it("does not mutate its input", () => {
      const before = clone(original);
      sanitizeSchemaForGemini(original);
      expect(original).toEqual(before);
    });
    it("keeps the structure: same fields, required lists, types and enums", () => {
      expect(shape(sanitizeSchemaForGemini(original))).toEqual(shape(original));
    });
    it("is idempotent", () => {
      const once = sanitizeSchemaForGemini(original);
      expect(sanitizeSchemaForGemini(once)).toEqual(once);
    });
  });

  it("WBS: array bounds survive as readable hints for the model", () => {
    const wbs = sanitizeSchemaForGemini(toJsonSchema(wizardSchemas.generateWbsSchema) as Json);
    const text = JSON.stringify(wbs);
    expect(text).toContain("3 to 14 items"); // workstreams
    expect(text).toContain("1 to 120 items"); // activities per workstream
    expect(text).toContain("value 0 to 1000"); // durations
    expect(text).toContain("whole number"); // lagDays
    expect(text).not.toMatch(/"(minItems|maxItems|maxLength|minimum|maximum)"/);
  });

  it("WBS: enums and nullable (anyOf) fields are untouched", () => {
    const text = JSON.stringify(
      sanitizeSchemaForGemini(toJsonSchema(wizardSchemas.generateWbsSchema) as Json)
    );
    expect(text).toContain("MONITORING_CONTROLLING");
    expect(text).toContain('"FS"');
    expect(text).toContain('"anyOf"');
    expect(text).toContain('"null"');
  });
});

describe("sanitizeSchemaForGemini: edge cases", () => {
  it("never treats a FIELD called like a keyword as a keyword", () => {
    const out = sanitizeSchemaForGemini({
      type: "object",
      properties: {
        default: { type: "string", maxLength: 5 },
        minimum: { type: "number", minimum: 1 },
        pattern: { type: "string" },
      },
      required: ["default", "minimum", "pattern"],
      additionalProperties: false,
    });
    expect(Object.keys(out.properties as Json)).toEqual(["default", "minimum", "pattern"]);
    expect(out.additionalProperties).toBeUndefined();
    expect(out.required).toEqual(["default", "minimum", "pattern"]);
  });
  it("turns const into a one-value enum and cleans $defs", () => {
    const out = sanitizeSchemaForGemini({
      $schema: "x",
      type: "object",
      properties: { kind: { const: "a" } },
      $defs: { d: { type: "string", minLength: 2, maxLength: 9 } },
    });
    expect(out.$schema).toBeUndefined();
    expect((out.properties as Json).kind).toEqual({ enum: ["a"] });
    expect(JSON.stringify(out.$defs)).not.toContain("minLength");
    expect(JSON.stringify(out.$defs)).toContain("2 to 9 characters");
  });
  it("appends hints to an existing description instead of replacing it", () => {
    const out = sanitizeSchemaForGemini({
      type: "array",
      description: "Tasks.",
      minItems: 1,
      maxItems: 4,
    });
    expect(out.description).toBe("Tasks. (1 to 4 items)");
  });
  it("describes one-sided and exact bounds", () => {
    expect(constraintHint({ type: "array", minItems: 2 })).toBe("(at least 2 items)");
    expect(constraintHint({ type: "string", maxLength: 80 })).toBe("(at most 80 characters)");
    expect(constraintHint({ type: "array", minItems: 3, maxItems: 3 })).toBe("(exactly 3 items)");
    expect(constraintHint({ type: "string" })).toBe("");
  });
});

describe("Gemini adapter: sanitized request, full Zod validation on the answer", () => {
  const state = newState();
  let url = "";
  let close: () => Promise<void>;
  beforeAll(async () => {
    const s = await startFakeAI(state);
    url = s.url;
    close = s.close;
  });
  afterAll(() => close());

  const gemini = () =>
    createProvider({
      providerId: "GEMINI",
      credentials: { apiKey: "test-key-1234" },
      baseUrl: url,
    });
  const request = () => ({
    system: "s",
    messages: [{ role: "user" as const, content: "plan" }],
    schema: wizardSchemas.generateWbsSchema,
    schemaName: "wbs",
    model: "any-model",
  });
  const activity = (key: string) => ({
    key,
    parentKey: null,
    name: "Do the work",
    description: "d",
    deliverable: "x",
    processGroup: "EXECUTING",
    durationO: 1,
    durationM: 2,
    durationP: 3,
    effortHours: null,
    ownerRole: "PM",
    isMilestone: false,
    isGate: false,
    dependsOn: [],
  });
  const ws = (n: number) => ({
    name: `Stream ${n}`,
    description: "d",
    activities: [activity(`a${n}`)],
  });

  it("sends a schema with no bounds or additionalProperties", async () => {
    state.requests.length = 0;
    state.answer = { workstreams: [ws(1), ws(2), ws(3)] };
    await gemini().generateStructured(request());
    const sent = state.requests.find((r) => r.path.includes(":generateContent"))!;
    const schema = sent.body.generationConfig.responseJsonSchema;
    expect(findDroppedKeywords(schema)).toEqual([]);
    expect(JSON.stringify(schema)).toContain("3 to 14 items");
  });

  it("still enforces the removed rules: too few workstreams is rejected by Zod", async () => {
    state.answer = { workstreams: [ws(1), ws(2)] }; // schema says min 3
    await expect(gemini().generateStructured(request())).rejects.toBeInstanceOf(AIValidationError);
  });

  it("still enforces ranges: a duration above the maximum is rejected", async () => {
    const bad = { ...activity("x"), durationP: 5000 };
    state.answer = { workstreams: [1, 2, 3].map((n) => ({ ...ws(n), activities: [bad] })) };
    await expect(gemini().generateStructured(request())).rejects.toBeInstanceOf(AIValidationError);
  });

  it("accepts a valid answer", async () => {
    state.answer = { workstreams: [ws(1), ws(2), ws(3)] };
    const { data } = await gemini().generateStructured(request());
    expect(data.workstreams).toHaveLength(3);
  });
});
