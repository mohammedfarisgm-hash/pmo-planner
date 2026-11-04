import type { PrismaClient } from "@prisma/client";
import { renumber } from "@/lib/plan/ops";
import { ensureStandardItems } from "@/lib/plan/standard";
import { templatePlan } from "@/lib/plan/templates";

/** Writes the built-in event plan, with PMBOK items and gates, into a project (same shape the wizard saves). */
export async function seedPlan(
  prisma: PrismaClient,
  projectId: string,
  /** Also writes what the wizard's own save writes for an event: the event day numbers, set-up "as late as possible", tear-down on the last day. */
  opts: { eventFlags?: boolean } = {}
) {
  const plan = renumber(ensureStandardItems(templatePlan("EVENT_CONFERENCE")));
  const ws = new Map<string, string>();
  for (const [i, w] of plan.workstreams.entries()) {
    const c = await prisma.workstream.create({
      data: { projectId, name: w.name, description: w.description || null, order: i },
    });
    ws.set(w.id, c.id);
  }
  const ids = new Map<string, string>();
  for (const [i, a] of plan.activities.entries()) {
    const c = await prisma.activity.create({
      data: {
        projectId,
        workstreamId: ws.get(a.workstreamId)!,
        wbsCode: a.wbsCode,
        name: a.name,
        description: a.description || null,
        deliverable: a.deliverable || null,
        processGroup: a.processGroup,
        durationO: a.durationO,
        durationM: a.durationM,
        durationP: a.durationP,
        effortHours: a.effortHours,
        ownerRole: a.ownerRole || null,
        isMilestone: a.isMilestone,
        isGate: a.isGate,
        standardKey: a.standardKey,
        order: i,
        ...(opts.eventFlags
          ? {
              eventDay: a.eventDay ?? null,
              finishBeforeEvent: !!a.finishBeforeEvent,
              heldToLastEventDay: !!a.heldToLastEventDay,
            }
          : {}),
      },
    });
    ids.set(a.id, c.id);
  }
  for (const a of plan.activities)
    if (a.parentId)
      await prisma.activity.update({
        where: { id: ids.get(a.id)! },
        data: { parentId: ids.get(a.parentId)! },
      });
  await prisma.dependency.createMany({
    data: plan.activities.flatMap((a) =>
      a.dependencies.map((d) => ({
        projectId,
        successorId: ids.get(a.id)!,
        predecessorId: ids.get(d.predecessorId)!,
        type: d.type,
        lagDays: d.lagDays,
      }))
    ),
  });
  return plan.activities.length;
}
