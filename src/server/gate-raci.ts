import "server-only";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import type { Actor } from "@/server/accounts";
import { alignGateAccountable, type RaciCell, type RaciWorkItem } from "@/lib/raci/model";
import { quadrantFor } from "@/lib/stakeholders/model";

/**
 * A gate's approver is its Accountable person in the RACI. The approver is chosen in the schedule step (or suggested when the
 * schedule is saved), usually AFTER the matrix was made, which left the two disagreeing: Plan Approval approved by the
 * Steering Committee while the matrix still named the Sponsor Accountable. Whenever an approver is written, the gates that
 * already have RACI cells are brought in line (`alignGateAccountable`); a gate with no cells yet is left for the matrix to be
 * made (the default RACI follows the approver too).
 *
 * The caller has already checked that the actor may edit the project (it is only called from services that did).
 * Returns how many gates were changed.
 */
export async function alignGateRaci(actor: Actor, projectId: string, via: string): Promise<number> {
  const gates = await prisma.activity.findMany({
    where: { projectId, isGate: true, approverStakeholderId: { not: null } },
    select: {
      id: true,
      wbsCode: true,
      name: true,
      ownerRole: true,
      standardKey: true,
      approverStakeholderId: true,
    },
  });
  if (gates.length === 0) return 0;
  const rows = await prisma.raciAssignment.findMany({
    where: { projectId, activityId: { in: gates.map((g) => g.id) } },
  });
  if (rows.length === 0) return 0;
  const [stakeholders, org] = await Promise.all([
    prisma.stakeholder.findMany({
      where: { projectId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, name: true, power: true, interest: true },
    }),
    prisma.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { quadrantThreshold: true },
    }),
  ]);
  const items: RaciWorkItem[] = gates.map((g) => ({
    id: g.id,
    wbsCode: g.wbsCode,
    name: g.name,
    ownerRole: g.ownerRole ?? "",
    isGate: true,
    standardKey: g.standardKey,
    approverStakeholderId: g.approverStakeholderId,
  }));
  const cells: RaciCell[] = rows.map((c) => ({
    activityId: c.activityId,
    stakeholderId: c.stakeholderId,
    role: c.role,
  }));
  const res = alignGateAccountable(
    items,
    stakeholders.map((s) => ({
      id: s.id,
      name: s.name,
      quadrant: quadrantFor(s.power, s.interest, org.quadrantThreshold),
    })),
    cells
  );
  if (res.repairs.length === 0) return 0;
  const gateIds = gates.map((g) => g.id);
  await prisma.$transaction(async (tx) => {
    await tx.raciAssignment.deleteMany({ where: { projectId, activityId: { in: gateIds } } });
    await tx.raciAssignment.createMany({ data: res.cells.map((c) => ({ ...c, projectId })) });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "RaciMatrix",
        entityId: projectId,
        action: "UPDATE",
        before: { assignments: cells.length },
        after: { assignments: res.cells.length, via, gatesAligned: res.repairs.length },
      },
      tx
    );
  });
  return res.repairs.length;
}
