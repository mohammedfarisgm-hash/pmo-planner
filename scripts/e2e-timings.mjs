// Prints how long each browser test took, from the JSON report of the last run (exports/e2e-results.json), slowest first, and
// the total. Informational: it never fails. For known issue 13 (one run was four times slower than the others): compare a
// slow run's list with a normal one, and read exports/e2e-server.log for what the server was doing.
import { existsSync, readFileSync } from "node:fs";

const file = process.argv[2] ?? "exports/e2e-results.json";
if (!existsSync(file)) {
  console.log(`No ${file} yet: run the browser tests first.`);
  process.exit(0);
}
const report = JSON.parse(readFileSync(file, "utf8"));
const rows = [];
const walk = (suite, trail) => {
  for (const spec of suite.specs ?? []) {
    for (const t of spec.tests ?? []) {
      const runs = t.results ?? [];
      rows.push({
        title: `${trail} > ${spec.title}`.replace(/^ > /, ""),
        ms: runs.reduce((s, r) => s + (r.duration ?? 0), 0),
        status: t.status ?? runs.at(-1)?.status ?? "?",
        attempts: runs.length,
      });
    }
  }
  for (const child of suite.suites ?? [])
    walk(child, [trail, child.title].filter(Boolean).join(" > "));
};
for (const s of report.suites ?? []) walk(s, "");
rows.sort((a, b) => b.ms - a.ms);
const total = rows.reduce((s, r) => s + r.ms, 0);
const sec = (ms) => `${(ms / 1000).toFixed(1)}s`.padStart(7);
console.log(
  `Browser tests: ${rows.length}, ${sec(total).trim()} of test time (workers run in parallel: wall time is less)`
);
for (const r of rows.slice(0, 15))
  console.log(
    `${sec(r.ms)}  ${r.status.padEnd(10)} ${r.attempts > 1 ? `(${r.attempts} attempts) ` : ""}${r.title.slice(0, 110)}`
  );
const retried = rows.filter((r) => r.attempts > 1);
if (retried.length)
  console.log(
    `Retried: ${retried.length} test(s): ${retried.map((r) => r.title.slice(0, 60)).join("; ")}`
  );
