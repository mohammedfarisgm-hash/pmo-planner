// Writes English and Arabic samples of every export into exports/samples/ (see tests/unit/exports/samples.test.ts).
import { spawnSync } from "node:child_process";
const r = spawnSync("npx", ["vitest", "run", "tests/unit/exports/samples.test.ts"], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, WRITE_EXPORT_SAMPLES: "1" },
});
process.exit(r.status ?? 1);
