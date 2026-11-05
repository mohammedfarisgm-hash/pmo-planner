import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROVIDER_ENV_VARS } from "../helpers/clear-provider-env";
import names from "../helpers/provider-env-vars.json";

// A real provider key in the developer's .env must never reach a test server. The browser tests' servers blank the variables in
// `tests/helpers/provider-env-vars.json`: that list has to cover every variable the AI configuration reads.
describe("the provider variables that tests blank", () => {
  const config = readFileSync("src/lib/ai/config.ts", "utf8");
  const read = [...new Set([...config.matchAll(/\benv\("([A-Z0-9_]+)"\)/g)].map((m) => m[1]))];

  it("the AI configuration reads provider variables this way (the check below is not empty)", () => {
    expect(read.length).toBeGreaterThan(10);
    expect(read).toContain("GEMINI_API_KEY");
  });

  it("every variable the AI configuration reads is on the list", () => {
    for (const v of read)
      expect(names, `${v} is read by src/lib/ai/config.ts but not blanked`).toContain(v);
  });

  it("the TypeScript helper and the JSON file are the same list, and the default provider is on it", () => {
    expect([...PROVIDER_ENV_VARS]).toEqual(names);
    expect(names).toContain("AI_DEFAULT_PROVIDER");
  });
});
