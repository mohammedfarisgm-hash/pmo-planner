import "server-only";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { assertOrgPermission } from "@/lib/auth/permissions";
import { logoDataUrlError, orgSettingsSchema, type OrgSettingsInput } from "@/lib/org/settings";
import { ragThresholdsError } from "@/lib/progress/metrics";
import type { Actor } from "@/server/accounts";

const SELECT = {
  id: true,
  name: true,
  defaultCurrency: true,
  logoUrl: true,
  quadrantThreshold: true,
  ragAmberPct: true,
  ragRedPct: true,
  allowChangeSelfApproval: true,
  defaultLocale: true,
  onboardingCompletedAt: true,
} as const;

/** What the audit log records for settings changes (never the logo image itself). */
const AUDIT_SELECT = {
  name: true,
  defaultCurrency: true,
  quadrantThreshold: true,
  ragAmberPct: true,
  ragRedPct: true,
  allowChangeSelfApproval: true,
} as const;

export class SettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsValidationError";
  }
}

/** Any member of the organization can read its settings (the header shows the logo). */
export async function getOrgSettings(actor: Actor) {
  return prisma.organization.findUniqueOrThrow({
    where: { id: actor.organizationId },
    select: SELECT,
  });
}

/** The organization's default currency: the new-project form and Step 1 start from it. Any member may read it. */
export async function getDefaultCurrency(actor: Actor): Promise<string> {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: actor.organizationId },
    select: { defaultCurrency: true },
  });
  return org.defaultCurrency;
}

export async function updateOrgSettings(actor: Actor, input: OrgSettingsInput) {
  assertOrgPermission(actor.role, "org:manage_settings");
  const parsed = orgSettingsSchema.safeParse(input);
  if (!parsed.success)
    throw new SettingsValidationError(parsed.error.issues[0]?.message ?? "Invalid settings");
  return prisma.$transaction(async (tx) => {
    const before = await tx.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: AUDIT_SELECT,
    });
    const amber = parsed.data.ragAmberPct ?? before.ragAmberPct;
    const red = parsed.data.ragRedPct ?? before.ragRedPct;
    const ragError = ragThresholdsError(amber, red);
    if (ragError) throw new SettingsValidationError(ragError);
    const after = await tx.organization.update({
      where: { id: actor.organizationId },
      data: parsed.data,
      select: AUDIT_SELECT,
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Organization",
        entityId: actor.organizationId,
        action: "UPDATE",
        before,
        after,
      },
      tx
    );
    return after;
  });
}

/** Sets or clears the org logo (a validated raster data URL). */
export async function setOrgLogo(actor: Actor, dataUrl: string | null) {
  assertOrgPermission(actor.role, "org:manage_branding");
  if (dataUrl !== null) {
    const err = logoDataUrlError(dataUrl);
    if (err) throw new SettingsValidationError(err);
  }
  return prisma.$transaction(async (tx) => {
    await tx.organization.update({
      where: { id: actor.organizationId },
      data: { logoUrl: dataUrl },
    });
    // The image itself is not written to the audit log, only whether a logo is set.
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Organization",
        entityId: actor.organizationId,
        action: "UPDATE",
        after: { logo: dataUrl ? "set" : "removed" },
      },
      tx
    );
  });
}

/** Marks first-run onboarding as done (finished or skipped). Idempotent. */
export async function completeOnboarding(actor: Actor) {
  assertOrgPermission(actor.role, "org:manage_settings");
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: actor.organizationId },
    select: { onboardingCompletedAt: true },
  });
  if (org.onboardingCompletedAt) return;
  await prisma.$transaction(async (tx) => {
    await tx.organization.update({
      where: { id: actor.organizationId },
      data: { onboardingCompletedAt: new Date() },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Organization",
        entityId: actor.organizationId,
        action: "UPDATE",
        after: { onboardingCompleted: true },
      },
      tx
    );
  });
}
