import type { PrismaClient } from "@prisma/client";

/**
 * What a person of the shared demo organization sees as that organization's own data: its settings, its people and their
 * roles and languages, its projects, its templates and how often each was used, its stakeholder library, its calendars and
 * holidays, and its AI configuration. The browser tests sign in as the demo users, so they work INSIDE this organization;
 * what they make there they must remove again, and the guard (`tests/helpers/demo-guard.ts`, the browser tests' global setup) compares this snapshot from
 * before the run with the one after it.
 *
 * Found in Phase 10 (slice B): the built-in Event template said "Used 52 times" in the demo organization. Every use came
 * from one browser test, whose projects were removed afterwards; the record of each use was not.
 *
 * Not in it, on purpose: what records activity (the audit log, the AI usage log, sign-in attempts). The tests act in the
 * organization, and that is what those logs are for.
 */
export const DEMO_ORG_USER = "pm@demo.test";

export type DemoSnapshot = Record<string, unknown>;

export async function takeDemoSnapshot(prisma: PrismaClient): Promise<DemoSnapshot | null> {
  const org = await prisma.organization.findFirst({
    where: { users: { some: { email: DEMO_ORG_USER } } },
    select: {
      id: true,
      name: true,
      defaultCurrency: true,
      defaultLocale: true,
      logoUrl: true,
      aiAllowPmOverride: true,
      quadrantThreshold: true,
      ragAmberPct: true,
      ragRedPct: true,
      allowChangeSelfApproval: true,
    },
  });
  if (!org) return null;
  const organizationId = org.id;
  const [members, projects, templates, uses, library, calendars, providers, routing, pricing] =
    await Promise.all([
      prisma.membership.findMany({
        where: { organizationId },
        select: { role: true, user: { select: { email: true, locale: true } } },
      }),
      prisma.project.findMany({
        where: { organizationId },
        select: { id: true, name: true, status: true },
      }),
      prisma.template.findMany({
        where: { organizationId },
        select: { id: true, name: true, visibility: true, archivedAt: true },
      }),
      prisma.templateUse.findMany({
        where: { organizationId },
        select: { templateId: true, builtIn: true },
      }),
      prisma.stakeholderLibraryEntry.findMany({
        where: { organizationId },
        select: { roleName: true, isExternal: true, defaultConcerns: true },
      }),
      prisma.calendar.findMany({
        where: { organizationId },
        select: {
          name: true,
          weekendDays: true,
          holidays: { where: { projectId: null }, select: { name: true, date: true } },
        },
      }),
      prisma.aIProviderConfig.findMany({
        where: { organizationId },
        select: { providerId: true, enabled: true, defaultModel: true },
      }),
      prisma.aICapabilityRouting.count({ where: { organizationId } }),
      prisma.aIModelPricing.count({ where: { organizationId } }),
    ]);
  const usesOf = new Map<string, number>();
  for (const u of uses) {
    const key = u.templateId ? `template ${u.templateId}` : `built-in ${u.builtIn}`;
    usesOf.set(key, (usesOf.get(key) ?? 0) + 1);
  }
  const sorted = (xs: string[]) => [...xs].sort();
  // the id differs between databases and says nothing a person sees
  const settings: Record<string, unknown> = { ...org };
  delete settings.id;
  return {
    settings,
    people: sorted(
      members.map((m) => `${m.user.email} ${m.role} language=${m.user.locale ?? "-"}`)
    ),
    projects: sorted(projects.map((p) => `${p.id} ${p.status} ${p.name}`)),
    templates: sorted(
      templates.map((t) => `${t.id} ${t.visibility}${t.archivedAt ? " archived" : ""} ${t.name}`)
    ),
    templateUses: sorted([...usesOf].map(([k, n]) => `${k}: ${n}`)),
    library: sorted(
      library.map(
        (e) => `${e.roleName}${e.isExternal ? " (external)" : ""}: ${e.defaultConcerns ?? ""}`
      )
    ),
    calendars: sorted(
      calendars.map(
        (c) =>
          `${c.name} weekend=${[...c.weekendDays].sort().join(",")} holidays=${sorted(
            c.holidays.map((h) => `${h.date.toISOString().slice(0, 10)} ${h.name}`)
          ).join("; ")}`
      )
    ),
    aiProviders: sorted(
      providers.map(
        (p) => `${p.providerId} ${p.enabled ? "enabled" : "disabled"} ${p.defaultModel ?? "-"}`
      )
    ),
    aiRouting: routing,
    aiPricing: pricing,
  };
}

/** What changed between two snapshots, one line per part; empty when nothing did. */
export function snapshotDifferences(before: DemoSnapshot, after: DemoSnapshot): string[] {
  const out: string[] = [];
  for (const part of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[part];
    const b = after[part];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    if (Array.isArray(a) && Array.isArray(b)) {
      const gone = a.filter((x) => !b.includes(x));
      const added = b.filter((x) => !a.includes(x));
      out.push(
        `${part}: ${[
          added.length ? `added ${JSON.stringify(added)}` : "",
          gone.length ? `removed ${JSON.stringify(gone)}` : "",
        ]
          .filter(Boolean)
          .join(", ")}`
      );
    } else out.push(`${part}: was ${JSON.stringify(a)}, is ${JSON.stringify(b)}`);
  }
  return out;
}
