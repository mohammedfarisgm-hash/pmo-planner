import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { IntakeForm } from "@/components/wizard/intake-form";

export default async function NewProjectPage() {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "project:create")) notFound();
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: actor.organizationId },
    select: { defaultCurrency: true },
  });
  return (
    <IntakeForm
      projectId={null}
      reached={1}
      canEdit
      defaultCurrency={org.defaultCurrency}
      initial={{
        name: "",
        description: "",
        type: "EVENT_CONFERENCE",
        customType: "",
        departmentUnit: "",
        budgetAmount: "",
        currency: org.defaultCurrency,
        scale: "MEDIUM",
        teamSize: "",
        constraints: "",
        deliverables: "",
        pmPosition: "Project Manager",
      }}
    />
  );
}
