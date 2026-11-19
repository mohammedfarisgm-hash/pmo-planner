// Runs the browser tests against a COMPILED build, on any OS (no cross-env needed).
//
//   node scripts/e2e.mjs build   the E2E build (`PMO_E2E_BUILD=1 next build`, the only build that may run the test-only
//                                switches, see src/lib/test-mode.ts), then the browser tests on it (scripts/e2e-server.mjs)
//   node scripts/e2e.mjs prod    a NORMAL production build, then the production smoke test (it must REFUSE those switches)
//
// Extra arguments go to Playwright (for example `-g "Step 5"`). `npm run ci` runs both, in that order. The two builds share
// `.next`: the second one replaces the first, which is why the order matters.
import { spawnSync } from "node:child_process";

const [mode, ...rest] = process.argv.slice(2);
const describe = (cmd, args, env) =>
  `> ${[cmd, ...args].join(" ")}${
    Object.keys(env).length
      ? `   (${Object.entries(env)
          .map(([k, v]) => `${k}=${v}`)
          .join(" ")})`
      : ""
  }`;
/** Runs a command; a failure stops the script with that command's exit status. */
const run = (cmd, args, env = {}) => {
  console.log(describe(cmd, args, env));
  const r = spawnSync(cmd, args, {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, ...env },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

// The build is run ONCE: a build that fails, fails the run. (While Next.js 16.4.3 was installed, a build started by a
// coding agent was stopped once by Next.js's own security-upgrade reminder and this script ran it a second time. Next.js
// was upgraded instead and that retry is gone: if a build stops for a new advisory, upgrade Next.js. docs/PROGRESS.md,
// "Next.js upgrade".)
const build = (env) => run("npx", ["next", "build"], env);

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
