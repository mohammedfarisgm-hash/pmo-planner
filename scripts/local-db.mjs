#!/usr/bin/env node
/**
 * Starts a local PostgreSQL (no Docker / admin rights needed) using the
 * `embedded-postgres` package, for development and integration tests when
 * Docker Compose isn't available. Docker Compose remains the real target.
 *
 *   node scripts/local-db.mjs            # start on port 54329 (foreground)
 *
 * Data lives in .local-db/ (gitignored). Database: pmo_planner.
 */
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";

const port = Number(process.env.LOCAL_DB_PORT ?? 54329);
const dir = ".local-db/data";
const pg = new EmbeddedPostgres({
  databaseDir: dir,
  user: "pmo",
  password: "pmo_dev_password",
  port,
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  onLog: (m) => console.log("[pg]", String(m).trim().split(/\r?\n/)[0]),
  onError: () => {},
});

if (!existsSync(`${dir}/PG_VERSION`)) await pg.initialise();
await pg.start();
try {
  await pg.createDatabase("pmo_planner");
} catch {
  /* already exists */
}
try {
  await pg.createDatabase("pmo_planner_test");
} catch {
  /* already exists */
}
console.log(`LOCAL_DB_READY postgresql://pmo:pmo_dev_password@localhost:${port}/pmo_planner`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);
