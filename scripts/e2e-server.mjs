// Serves the PRODUCTION BUILD (.next, made by `next build`) for the browser tests.
//
// Why not `next start`: it forces NODE_ENV=production, and in production the app REFUSES the test-only switches
// (the fixed clock, AI_DEFAULT_PROVIDER, the Mock provider; see src/lib/test-mode.ts). That refusal is a safety property and
// stays. The browser tests need those switches, so the build is served through Next's own server API with NODE_ENV=test: the
// code that runs is the compiled build (no on-demand route compilation, which is what made test timings uneven under
// `next dev`), only the environment name differs. Never use this to serve a real deployment.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import next from "next";

// Hermetic, like the unit and integration setups: a real provider key in the developer's .env must never be used by a browser
// test. (Playwright's webServer blanks these too; this makes a server started by hand safe as well. Blank, not deleted:
// Next re-reads .env and fills in anything that is undefined.)
const providerVars = JSON.parse(
  readFileSync(new URL("../tests/helpers/provider-env-vars.json", import.meta.url), "utf8")
);
for (const name of providerVars) process.env[name] = "";
process.env.AI_DEFAULT_PROVIDER = "MOCK";

process.env.NODE_ENV = "test";
const port = Number(process.env.PORT ?? 3000);
const app = next({ dev: false, dir: process.cwd(), hostname: "localhost", port });
const handle = app.getRequestHandler();
await app.prepare();
createServer((req, res) => handle(req, res)).listen(port, () => {
  console.log(`e2e production build ready on http://localhost:${port}`);
});
