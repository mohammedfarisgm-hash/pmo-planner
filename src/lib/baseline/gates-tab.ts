import type { Blocker } from "./readiness";

/**
 * What Step 7's "Milestones and gates" tab lists as things to fix, and so what its label counts ("(2 to fix)"): the
 * blockers of the first baseline. Once a project has a baseline the tab only says so (a new baseline is set on the
 * History page, which lists its own blockers), so there is nothing here to fix and nothing to count. The label and the
 * list both read this, so the count is always what is listed (a baselined project said "(1 to fix)" over an empty tab:
 * Phase 10, slice B2).
 */
export function gatesTabToFix(view: {
  baselined: boolean;
  blockers: readonly Blocker[];
}): Blocker[] {
  return view.baselined ? [] : [...view.blockers];
}
