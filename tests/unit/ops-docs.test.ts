import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

/**
 * The procedures written for a person to follow (Docker verification, live provider tests, export samples) must not drift
 * from the files they refer to: a script that has a syntax error, a variable the example file does not have, a font path that
 * moved, would only be found by someone following the steps.
 */
const read = (p: string) => readFileSync(p, "utf8");

describe("scripts/verify-docker.sh", () => {
  const script = read("scripts/verify-docker.sh");

  it("is valid Bash", () => {
    const r = spawnSync("bash", ["-n", "scripts/verify-docker.sh"], { encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  it("refers to services and files that exist", () => {
    const compose = read("docker-compose.yml");
    expect(compose).toMatch(/^ {2}postgres:/m);
    expect(compose).toMatch(/^ {2}app:/m);
    expect(script).toContain("dc exec -T postgres");
    expect(script).toContain("dc build app");
    expect(existsSync("assets/fonts/noto-sans-arabic/arabic-400.woff")).toBe(true);
    expect(script).toContain("assets/fonts/noto-sans-arabic/arabic-400.woff");
    expect(
      readdirSync("prisma/migrations").filter((d) => !d.endsWith(".toml")).length
    ).toBeGreaterThan(10);
    // the page text it greps for is what the sign-in page says
    expect(read("messages/en.json")).toContain('"signInTitle": "Sign in to PMO Planner"');
  });

  it("uses its own compose project and never deletes the volumes of a normal run", () => {
    expect(script).toContain('PROJECT="pmo-verify"');
    expect(script).toContain('docker compose -p "$PROJECT"');
    expect(script).not.toMatch(/docker compose down/); // only through dc (the pmo-verify project)
  });
});

describe("docs/LIVE-PROVIDER-TESTS.md", () => {
  it("names only environment variables that .env.example has, and every provider of the live test", () => {
    const doc = read("docs/LIVE-PROVIDER-TESTS.md");
    const example = read(".env.example");
    const names = new Set([...doc.matchAll(/`([A-Z][A-Z0-9_]{3,})`/g)].map((m) => m[1]));
    const vars = [...names].filter((n) =>
      /_(KEY|MODEL|ENDPOINT|DEPLOYMENT|VERSION|REGION|URL|ID)$|^AWS_|^AI_DEFAULT/.test(n)
    );
    expect(vars.length).toBeGreaterThan(10);
    for (const v of vars) expect(example, v).toContain(`${v}=`);
    for (const provider of [
      "Anthropic",
      "OpenAI",
      "Gemini",
      "Azure OpenAI",
      "Bedrock",
      "OpenRouter",
      "Ollama",
    ])
      expect(doc).toContain(provider);
  });

  it("the command it gives exists", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["test:live"]).toBeTruthy();
    expect(existsSync("tests/live/providers.live.test.ts")).toBe(true);
  });
});

describe("docs/EXPORT-CHECKLIST.md", () => {
  it("lists every sample file the sample script writes, and the command exists", () => {
    const doc = read("docs/EXPORT-CHECKLIST.md");
    const script = read("tests/integration/export-samples.test.ts");
    for (const f of [
      "plan-workbook-en.xlsx",
      "plan-workbook-ar.xlsx",
      "schedule-en.csv",
      "schedule-ar.csv",
      "project-plan-en.pdf",
      "project-plan-ar.pdf",
      "status-deck-en.pptx",
      "status-deck-ar.pptx",
      "ms-project.xml",
    ]) {
      expect(doc, f).toContain(f);
      const stem = f.replace(/-(en|ar)(\.\w+)$/, "$2");
      expect(script, stem).toContain(stem.replace(/(\.\w+)$/, ""));
    }
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["samples:exports"]).toBe("node scripts/samples-exports.mjs");
  });
});

describe("the build of the browser tests (scripts/e2e.mjs) and the framework version", () => {
  const script = read("scripts/e2e.mjs");

  it("builds once: a build that fails, fails the run (no second attempt)", () => {
    // One place runs `next build`, through `run`, which stops the script on a failure.
    expect(script.match(/"next", "build"/g)).toHaveLength(1);
    expect(script).toContain('const build = (env) => run("npx", ["next", "build"], env);');
    expect(script).toContain("if (r.status !== 0) process.exit(r.status ?? 1);");
    // Nothing reads Next.js's reminder receipts or tries a command again.
    expect(script).not.toMatch(/next-agentic-upgrade-retries|once more|attempt\(/);
    expect(script.match(/spawnSync\(/g)).toHaveLength(2); // `run`, and the timings report after the tests
  });

  it("Next.js and its lint preset are pinned to the same exact version, one without the two advisories", () => {
    const pkg = JSON.parse(read("package.json")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const next = pkg.dependencies.next;
    expect(next).toMatch(/^\d+\.\d+\.\d+$/); // exact: an upgrade is a decision, not a side effect of an install
    expect(pkg.devDependencies["eslint-config-next"]).toBe(next);
    const [major, minor, patch] = next.split(".").map(Number);
    // GHSA-mfr8-8qww-v76h and GHSA-vc7v-qv4w-wrv8 were fixed in 16.4.5.
    expect(major > 16 || (major === 16 && (minor > 4 || (minor === 4 && patch >= 5)))).toBe(true);
    const lock = JSON.parse(read("package-lock.json")) as {
      packages: Record<string, { version: string }>;
    };
    expect(lock.packages["node_modules/next"].version).toBe(next);
  });
});

describe("the files the guides name", () => {
  // A path a guide names that is not there sends the reader to nothing: CLAUDE.md told every contributor to call
  // src/lib/db/guards.ts, which nothing used, until it was removed. docs/PROGRESS.md is history and may name what was
  // removed later, so it is not read here. A pattern (with * or { }) or a placeholder (< >) is not a path.
  const GUIDES = [
    "CLAUDE.md",
    "README.md",
    "docs/USER-GUIDE.md",
    "docs/ADMIN-GUIDE.md",
    "docs/DOCKER-VERIFY.md",
    "docs/LIVE-PROVIDER-TESTS.md",
    "docs/EXPORT-CHECKLIST.md",
  ];
  const namedPaths = (doc: string) =>
    [...read(doc).matchAll(/`((?:src|tests|scripts|prisma|docs|messages|assets)\/[^`\s]*)`/g)]
      .map((m) => m[1].replace(/[),.:;]+$/, ""))
      .filter((p) => !/[*<>{}]/.test(p));

  it.each(GUIDES)("%s names only files and folders that exist", (doc) => {
    const missing = [...new Set(namedPaths(doc))].filter((p) => !existsSync(p));
    expect(missing).toEqual([]);
  });

  it("reads the paths CLAUDE.md names (it names a great many)", () => {
    expect(namedPaths("CLAUDE.md").length).toBeGreaterThan(150);
    expect(namedPaths("CLAUDE.md")).toContain("src/lib/db/tenant.ts");
  });
});
