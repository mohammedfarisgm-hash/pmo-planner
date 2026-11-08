import "server-only";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { assertOrgPermission } from "@/lib/auth/permissions";
import { isLocale } from "@/i18n/config";
import type { Actor } from "@/server/accounts";

export class LocaleError extends Error {
  constructor() {
    super("Unsupported language");
    this.name = "LocaleError";
  }
}

/** A person chooses their own language (`null` = follow the organization's default). Only ever their OWN row. */
export async function setUserLocale(actor: Actor, locale: string | null) {
  if (locale !== null && !isLocale(locale)) throw new LocaleError();
  await prisma.$transaction(async (tx) => {
    const before = await tx.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { locale: true },
    });
    await tx.user.update({ where: { id: actor.userId }, data: { locale } });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "User",
        entityId: actor.userId,
        action: "UPDATE",
        before: { locale: before.locale },
        after: { locale },
      },
      tx
    );
  });
}

/** The organization's default language: what people see until they choose their own. Org Admin only. */
export async function setOrgDefaultLocale(actor: Actor, locale: string) {
  assertOrgPermission(actor.role, "org:manage_settings");
  if (!isLocale(locale)) throw new LocaleError();
  await prisma.$transaction(async (tx) => {
    const before = await tx.organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { defaultLocale: true },
    });
    await tx.organization.update({
      where: { id: actor.organizationId },
      data: { defaultLocale: locale },
    });
    await writeAudit(
      {
        organizationId: actor.organizationId,
        userId: actor.userId,
        entityType: "Organization",
        entityId: actor.organizationId,
        action: "UPDATE",
        before: { defaultLocale: before.defaultLocale },
        after: { defaultLocale: locale },
      },
      tx
    );
  });
}
