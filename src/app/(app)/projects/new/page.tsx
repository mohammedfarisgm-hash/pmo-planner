import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { IntakeForm } from "@/components/wizard/intake-form";
import { listTemplates } from "@/server/templates";
import { getDefaultCurrency } from "@/server/org-settings";
import { isProjectType } from "@/lib/plan/project-types";

export default async function NewProjectPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>;
}) {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "project:create")) notFound();
  const sp = await searchParams;
  // Templates the person may start from (none if they have no template access).
  const templates = hasOrgPermission(actor.role, "template:use")
    ? (await listTemplates(actor)).filter((t) => !t.invalid)
    : [];
  const defaultCurrency = await getDefaultCurrency(actor);
  // Opened from a template ("Start a project"): its project type is the starting point.
  const chosen = templates.find((t) => t.ref === sp.template);
  const startType =
    chosen && isProjectType(chosen.projectType) ? chosen.projectType : "EVENT_CONFERENCE";
  return (
    <IntakeForm
      projectId={null}
      reached={1}
      canEdit
      defaultCurrency={defaultCurrency}
      templates={templates.map((t) => ({
        ref: t.ref,
        name: t.name,
        projectType: t.projectType,
        kind: t.kind,
        counts: t.counts,
        usageCount: t.usageCount,
        ownerName: t.ownerName,
        isMine: t.isMine,
      }))}
      initialTemplate={sp.template ?? ""}
      initial={{
        name: "",
        description: "",
        type: startType,
        customType: "",
        departmentUnit: "",
        budgetAmount: "",
        currency: defaultCurrency,
        scale: "MEDIUM",
        teamSize: "",
        constraints: "",
        deliverables: "",
        pmPosition: "Project Manager",
      }}
    />
  );
}
