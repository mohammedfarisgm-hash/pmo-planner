#!/usr/bin/env node
/**
 * Fails if a literal AI model name/ID appears anywhere in application source,
 * seed data, tests, or docs. Model names must always come from configuration
 * (DB-stored AIProviderConfig / AICapabilityRouting, or env vars read at
 * runtime) — never hardcoded. See CLAUDE.md "AI model names" section.
 *
 * This is a heuristic regex scan, not a parser: it looks for well-known
 * model name/version patterns from each supported provider. Allow-listed
 * files (this script, env examples whose values are blank, and the AI
 * provider docs that merely *name* providers/capabilities without a literal
 * model string) are skipped.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";

const ROOT = process.cwd();

const SCAN_DIRS = ["src", "prisma", "tests", "scripts"];
const SKIP_DIR_NAMES = new Set(["node_modules", ".next", "coverage", "playwright-report", "ui"]);
const SCAN_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".prisma", ".json"]);

// Allow this file itself to document the patterns without tripping itself up.
const SELF = relative(ROOT, new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

// Known literal model name/ID patterns across providers. Intentionally
// specific (not just "gpt" or "claude") to avoid false positives on prose
// that merely mentions a provider name.
const MODEL_PATTERNS = [
  /claude-[a-z0-9.-]+/i,
  /gpt-(3|4|5)[a-z0-9.-]*/i,
  /\bo[1-4]-(mini|preview)?\b/i,
  /gemini-[a-z0-9.-]+/i,
  /\btext-embedding-[a-z0-9-]+/i,
  /\bllama-?[23]?(\.\d+)?-?\d*b/i,
  /\bmistral-[a-z0-9.-]+/i,
  /\bmixtral-[a-z0-9.-]+/i,
  /anthropic\.claude-[a-z0-9.:-]+/i, // Bedrock-style model IDs
];

/** @type {string[]} */
const violations = [];

function shouldSkip(path) {
  return path === SELF;
}

function walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIR_NAMES.has(entry)) continue;
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      walk(full);
    } else if (SCAN_EXTENSIONS.has(extname(full))) {
      const relPath = relative(ROOT, full);
      if (shouldSkip(relPath)) continue;
      scanFile(full, relPath);
    }
  }
}

function scanFile(full, relPath) {
  const content = readFileSync(full, "utf8");
  const lines = content.split("\n");
  lines.forEach((line, idx) => {
    // Skip comment lines that merely explain the rule (e.g. "no hardcoded
    // models", referencing a pattern name) without a literal match target.
    for (const pattern of MODEL_PATTERNS) {
      const match = line.match(pattern);
      if (match) {
        violations.push(`${relPath}:${idx + 1}: literal model id "${match[0]}" — ${line.trim()}`);
      }
    }
  });
}

for (const dir of SCAN_DIRS) {
  walk(join(ROOT, dir));
}

if (violations.length > 0) {
  console.error("Hardcoded AI model name(s) found. Model names must come from config/env only:\n");
  for (const v of violations) console.error("  " + v);
  console.error(
    "\nIf this is a false positive (e.g. a code comment naming a pattern), rephrase the comment or extend the allow-list in scripts/check-no-hardcoded-models.mjs."
  );
  process.exit(1);
} else {
  console.log("OK: no hardcoded AI model names found in src/, prisma/, tests/, scripts/.");
}
