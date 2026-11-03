import "server-only";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { loadEditable } from "@/server/wizard";
import { registerNameFor } from "@/lib/stakeholders/roles";
import type { Actor } from "@/server/accounts";

/**
 * Makes the plan say what the register says. A template names its owners by function ("Marketing Lead", "Finance
 * Partner", "Sales Lead"); the stakeholder register (and so the RACI) has the same functions under the library's names
 * ("Marketing & Communications", "CFO / Finance", "Sales"). This renames each activity's and each risk's owner role to the
 * register entry it is (`registerNameFor`: the same mapping that stops "add missing owner roles" from adding a duplicate),
 * so every owner role in the plan is a stakeholder. A role the register does not have is left as it is (it is what "add
 * missing owner roles" adds). Idempotent; audited; it changes only the text of owner roles, never dates or links.
 */
export async function alignOwnerRoles(
  actor: Actor,
  projectId: string
): Promise<{ renamed: { from: string; to: string; activities: number; risks: number }[] }> {
  const project = await loadEditable(actor, projectId);
  const [register, activities, risks] = await Promise.all([
    prisma.stakeholder.findMany({ where: { projectId: project.id }, select: { name: true } }),
    prisma.activity.findMany({
      where: { projectId: project.id, ownerRole: { not: null } },
      select: { ownerRole: true },
    }),
    prisma.risk.findMany({
      where: { projectId: project.id, ownerRole: { not: null } },
      select: { ownerRole: true },
    }),
  ]);
  const roles = new Set(
    [...activities, ...risks].map((x) => (x.ownerRole ?? "").trim()).filter(Boolean)
  );
  const renames = new Map<string, string>();
  for (const role of roles) {
    const to = registerNameFor(role, register);
    if (to && to !== role) renames.set(role, to);
  }
  if (renames.size === 0) return { renamed: [] };

  const renamed: { from: string; to: string; activities: number; risks: number }[] = [];
  await prisma.$transaction(async (tx) => {
    for (const [from, to] of renames) {
      const a = await tx.activity.updateMany({
        where: { projectId: project.id, ownerRole: from },
        data: { ownerRole: to },
      });
      const r = await tx.risk.updateMany({
        where: { projectId: project.id, ownerRole: from },
        data: { ownerRole: to },
      });
      renamed.push({ from, to, activities: a.count, risks: r.count });
    }
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "OwnerRoles",
        entityId: project.id,
        action: "UPDATE",
        after: { renamed },
      },
      tx
    );
  });
  return { renamed };
}
