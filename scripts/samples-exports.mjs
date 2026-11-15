// Writes English and Arabic samples of every export into exports/samples/ from ONE real project (built through the app's own
// services, on the fixed clock): see tests/integration/export-samples.test.ts. Needs the local database (npm run db:local).
import { spawnSync } from "node:child_process";
const r = spawnSync(
  "npx",
  [
    "vitest",
    "run",
    "-c",
    "vitest.integration.config.mts",
    "tests/integration/export-samples.test.ts",
  ],
  { stdio: "inherit", shell: true, env: { ...process.env, WRITE_EXPORT_SAMPLES: "1" } }
);
process.exit(r.status ?? 1);
