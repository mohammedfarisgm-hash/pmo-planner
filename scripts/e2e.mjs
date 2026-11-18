// Runs the browser tests against a COMPILED build, on any OS (no cross-env needed).
//
//   node scripts/e2e.mjs build   the E2E build (`PMO_E2E_BUILD=1 next build`, the only build that may run the test-only
//                                switches, see src/lib/test-mode.ts), then the browser tests on it (scripts/e2e-server.mjs)
//   node scripts/e2e.mjs prod    a NORMAL production build, then the production smoke test (it must REFUSE those switches)
//
// Extra arguments go to Playwright (for example `-g "Step 5"`). `npm run ci` runs both, in that order. The two builds share
// `.next`: the second one replaces the first, which is why the order matters.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const [mode, ...rest] = process.argv.slice(2);
const describe = (cmd, args, env) =>
  `> ${[cmd, ...args].join(" ")}${
    Object.keys(env).length
      ? `   (${Object.entries(env)
          .map(([k, v]) => `${k}=${v}`)
          .join(" ")})`
      : ""
  }`;
/** Runs a command and gives its exit status (it does not stop the script). */
const attempt = (cmd, args, env = {}) => {
  console.log(describe(cmd, args, env));
  const r = spawnSync(cmd, args, {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, ...env },
  });
  return r.status ?? 1;
};
const run = (cmd, args, env = {}) => {
  const status = attempt(cmd, args, env);
  if (status !== 0) process.exit(status);
};

// When the installed Next.js has a published security advisory and `next build` is started by a coding agent, Next.js
// stops the build ONCE to show its upgrade reminder, leaves a receipt under `.next/cache` and says to run the same
// command again; the second run goes on (with a warning) if it starts within five minutes. In `npm run ci` the next
// build is half an hour away, so the reminder stopped every run. The build is therefore run again, once, and only when
// Next.js has just left that receipt: a build that fails for any other reason still fails. The reminder stays in the
// log. This does not answer the reminder: upgrading Next.js is a decision for a person (docs/PROGRESS.md).
const REMINDER_RECEIPTS = join(".next", "cache", "next-agentic-upgrade-retries");
const RECEIPT_IS_FRESH_MS = 4 * 60 * 1000;
const reminderJustShown = () =>
  existsSync(REMINDER_RECEIPTS) &&
  readdirSync(REMINDER_RECEIPTS).some(
    (f) =>
      f.endsWith(".json") &&
      Date.now() - statSync(join(REMINDER_RECEIPTS, f)).mtimeMs < RECEIPT_IS_FRESH_MS
  );
const build = (env) => {
  const status = attempt("npx", ["next", "build"], env);
  if (status === 0) return;
  if (!reminderJustShown()) process.exit(status);
  console.log(
    "\n> next build stopped to show the Next.js upgrade reminder above (a known advisory for the installed version)." +
      "\n> Running the same build once more, as the reminder says. The upgrade itself is still to be decided.\n"
  );
  run("npx", ["next", "build"], env);
};

if (mode === "build") {
  build({ PMO_E2E_BUILD: "1" });
  try {
    run("npx", ["playwright", "test", ...rest], { E2E_SERVER: "build" });
  } finally {
    // Per-test durations of this run (informational; never fails).
    spawnSync("node", ["scripts/e2e-timings.mjs"], { stdio: "inherit", shell: true });
  }
} else if (mode === "prod") {
  // A build WITHOUT the marker (PMO_E2E_BUILD is explicitly cleared in case the caller's shell has it).
  build({ PMO_E2E_BUILD: "" });
  run("npx", ["playwright", "test", "-c", "playwright.prod.config.ts", ...rest]);
} else {
  console.error("Usage: node scripts/e2e.mjs build|prod [playwright arguments]");
  process.exit(2);
}
