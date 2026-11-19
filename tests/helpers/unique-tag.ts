/**
 * A tag for the names of what a browser test creates (projects, templates, e-mail addresses), unique to the worker
 * PROCESS that made it.
 *
 * A spec file's tag used to be `Date.now()`. Playwright starts its workers together, so two of them can load the same
 * spec file in the same millisecond and get the same tag. In a file whose `beforeAll` makes fixtures (each worker makes
 * its own), both workers then gave them the SAME names, and the first worker to finish the file removed them by name:
 * its own and the other worker's. The other worker's next test opened a project that no longer existed, got the
 * "not found" page and failed with "waiting for React to hydrate the page" (there was nothing to hydrate). It passed on
 * the retry, in a new worker with a new tag. That was the "unexplained" flaky test of `a11y.spec.ts`, seen twice in about
 * twenty-five full runs; forcing both workers to the same tag reproduces it every time (docs/PROGRESS.md, section 1av).
 *
 * The process id makes the tag different in two workers that exist at the same moment; the time keeps it different from
 * an earlier run. Digits only, so it can go in a name, an e-mail address or a search.
 */
export function uniqueTag(): string {
  return `${Date.now()}${process.pid}`;
}
