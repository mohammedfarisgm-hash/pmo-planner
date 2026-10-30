import { cleanUpStandardItems } from "./cleanup";
import { renumber } from "./ops";
import { reduceTransitive } from "./reduce";
import { STANDARD_KEYS, ensureStandardItems } from "./standard";
import { templatePlan } from "./templates";
import type { Plan } from "./types";

/**
 * The plan of the seeded demo project "Annual Partner Conference (demo)": the built-in event template with every PMBOK item
 * and gate exactly once, no redundant links and no separate management workstream. It throws if that is ever not true, so a
 * change to the template or the enforcement cannot quietly give the demo a duplicate.
 */
export function demoPlan(): Plan {
  const plan = renumber(
    reduceTransitive(ensureStandardItems(templatePlan("EVENT_CONFERENCE"))).plan
  );
  for (const key of STANDARD_KEYS)
    if (plan.activities.filter((a) => a.standardKey === key).length !== 1)
      throw new Error(`The demo plan must have ${key} exactly once`);
  if (cleanUpStandardItems(plan).changed)
    throw new Error("The demo plan must not need cleaning up");
  return plan;
}
