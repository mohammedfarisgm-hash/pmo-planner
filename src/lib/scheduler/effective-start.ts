import type { Day } from "./calendar";

/**
 * The day work can really begin: the earliest start the person gave, or TODAY if that day has passed (nothing that has not
 * begun can start in the past). One rule for Step 5, Step 6, the baseline readiness check and the first baseline, so the
 * numbers they show are the numbers the dashboard shows the same day. After the first baseline the start stays as it was
 * (`frozen`): work that has begun is pinned to when it happened, and the preparation is counted from today instead
 * (`countFrom` in `fitToWindow` / `computePlanSchedule`). Days are `YYYY-MM-DD`, so comparing them as strings is exact.
 */
export function effectiveStart(start: Day, today: Day, opts: { frozen: boolean }): Day {
  return !opts.frozen && today > start ? today : start;
}
