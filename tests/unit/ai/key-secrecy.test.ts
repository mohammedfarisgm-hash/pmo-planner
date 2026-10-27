import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Static guards for "API keys never reach the browser". The runtime check (a
 * real page render scanned for the key) lives in the Phase 2 manual verification
 * and the integration suite; these tests stop regressions at code level.
 */
const ROOT = process.cwd();

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e)) out.push(p);
  }
  return out;
}
const rel = (p: string) => p.replace(ROOT, "").replace(/\\/g, "/");

describe("server-only boundaries", () => {
  const serverModules = [
    "src/lib/ai/config.ts",
    "src/lib/ai/cost.ts",
    "src/lib/ai/orchestrator.ts",
    "src/lib/ai/rate-limit.ts",
    "src/server/ai-admin.ts",
  ];
  it.each(serverModules)("%s imports server-only", (f) => {
    expect(readFileSync(join(ROOT, f), "utf8")).toMatch(/^import "server-only";/m);
  });

  it("no client component imports AI server code, the crypto module or the DB", () => {
    const offenders: string[] = [];
    for (const f of walk(join(ROOT, "src"))) {
      const src = readFileSync(f, "utf8");
      if (!/^\s*["']use client["']/.test(src)) continue;
      if (
        /from "@\/(lib\/ai|lib\/crypto|lib\/db|server)\//.test(src) &&
        !/import type/.test(
          src.split("\n").find((l) => /from "@\/(lib\/ai|lib\/crypto|lib\/db|server)\//.test(l)) ??
            ""
        )
      ) {
        offenders.push(rel(f));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no NEXT_PUBLIC_ variable names an AI key or secret", () => {
    const offenders: string[] = [];
    for (const f of [...walk(join(ROOT, "src")), join(ROOT, ".env.example")]) {
      const src = readFileSync(f, "utf8");
      if (/NEXT_PUBLIC_[A-Z_]*(KEY|SECRET|TOKEN|ANTHROPIC|OPENAI|GEMINI|BEDROCK)/.test(src))
        offenders.push(rel(f));
    }
    expect(offenders).toEqual([]);
  });
});

describe("the admin view type carries no secret material", () => {
  it("ProviderConfigView exposes only a hint, never keys or ciphertext", () => {
    const src = readFileSync(join(ROOT, "src/server/ai-admin.ts"), "utf8");
    const view = /export interface ProviderConfigView \{([\s\S]*?)\n\}/.exec(src)![1];
    expect(view).toMatch(/hasCredentials: boolean/);
    expect(view).toMatch(/credentialHint: string \| null/);
    expect(view).not.toMatch(
      /apiKey|secretAccessKey|accessKeyId|sessionToken|encryptedCredentials/
    );
  });
});
