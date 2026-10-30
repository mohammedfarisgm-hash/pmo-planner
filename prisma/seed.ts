/**
 * Seed: a demo organization with one user per role, a Sun-Thu calendar with
 * sample holidays, the default stakeholder library, and one project in planning with a clean plan (the built-in
 * event template: every PMBOK item and gate exactly once, no redundant links, no separate management workstream).
 * Idempotent: re-running wipes and recreates only the demo org.
 *
 * Demo logins (password for all: "Demo1234!"):
 *   admin@demo.test, pm@demo.test, member@demo.test, viewer@demo.test
 * No AI provider is seeded; the app falls back to the Mock provider in dev.
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { demoPlan } from "../src/lib/plan/demo";

const prisma = new PrismaClient();
const DEMO_ORG_NAME = "Demo Organization";
const PASSWORD = "Demo1234!";

const LIBRARY: { roleName: string; isExternal: boolean; defaultConcerns: string }[] = [
  {
    roleName: "CEO / General Manager",
    isExternal: false,
    defaultConcerns: "Strategic fit, ROI, reputation",
  },
  {
    roleName: "Project Sponsor",
    isExternal: false,
    defaultConcerns: "Delivery against business case, budget",
  },
  {
    roleName: "Steering Committee",
    isExternal: false,
    defaultConcerns: "Governance, key decisions, risk exposure",
  },
  {
    roleName: "CFO / Finance",
    isExternal: false,
    defaultConcerns: "Budget control, cash flow, cost reporting",
  },
  {
    roleName: "Procurement",
    isExternal: false,
    defaultConcerns: "Vendor selection, contract terms, lead times",
  },
  {
    roleName: "Legal & Compliance",
    isExternal: false,
    defaultConcerns: "Contracts, regulatory and policy compliance",
  },
  {
    roleName: "HR",
    isExternal: false,
    defaultConcerns: "Staffing, training, change impact on people",
  },
  {
    roleName: "IT / Security",
    isExternal: false,
    defaultConcerns: "Security, integration, support load",
  },
  {
    roleName: "Marketing & Communications",
    isExternal: false,
    defaultConcerns: "Brand, messaging, launch timing",
  },
  { roleName: "Sales", isExternal: false, defaultConcerns: "Customer impact, revenue, enablement" },
  {
    roleName: "Operations",
    isExternal: false,
    defaultConcerns: "Business continuity, process fit",
  },
  {
    roleName: "Customer Service",
    isExternal: false,
    defaultConcerns: "Support readiness, customer experience",
  },
  { roleName: "Facilities", isExternal: false, defaultConcerns: "Space, logistics, safety" },
  { roleName: "Quality", isExternal: false, defaultConcerns: "Standards, acceptance criteria" },
  {
    roleName: "External Vendors / Suppliers",
    isExternal: true,
    defaultConcerns: "Scope clarity, payment terms, schedule",
  },
  {
    roleName: "Customers / End Users",
    isExternal: true,
    defaultConcerns: "Usability, availability, value",
  },
  { roleName: "Partners", isExternal: true, defaultConcerns: "Alignment, shared commitments" },
  {
    roleName: "Regulators",
    isExternal: true,
    defaultConcerns: "Compliance and reporting obligations",
  },
  {
    roleName: "Board",
    isExternal: false,
    defaultConcerns: "Enterprise risk, strategy, major spend",
  },
];

// Illustrative dates (Gregorian). Org Admins maintain the real list in the UI.
const HOLIDAYS: { name: string; date: string }[] = [
  { name: "Sample public holiday 1", date: "2027-02-22" },
  { name: "Sample public holiday 2", date: "2027-05-17" },
  { name: "Sample public holiday 3", date: "2027-09-23" },
];

async function main() {
  const existing = await prisma.organization.findFirst({ where: { name: DEMO_ORG_NAME } });
  if (existing) {
    // Project.ownerId is RESTRICT on purpose, so projects go before users.
    await prisma.project.deleteMany({ where: { organizationId: existing.id } });
    await prisma.organization.delete({ where: { id: existing.id } });
  }

  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const org = await prisma.organization.create({ data: { name: DEMO_ORG_NAME } });

  const mk = async (
    name: string,
    email: string,
    role: "ORG_ADMIN" | "PROJECT_MANAGER" | "TEAM_MEMBER" | "VIEWER"
  ) => {
    const user = await prisma.user.create({
      data: { organizationId: org.id, name, email, passwordHash },
    });
    await prisma.membership.create({ data: { organizationId: org.id, userId: user.id, role } });
    return user;
  };
  const admin = await mk("Alex Admin", "admin@demo.test", "ORG_ADMIN");
  const pm = await mk("Priya Manager", "pm@demo.test", "PROJECT_MANAGER");
  const member = await mk("Tariq Member", "member@demo.test", "TEAM_MEMBER");
  await mk("Vera Viewer", "viewer@demo.test", "VIEWER");

  const calendar = await prisma.calendar.create({
    data: { organizationId: org.id, name: "Default (Sun-Thu)", weekendDays: [5, 6] },
  });
  await prisma.holiday.createMany({
    data: HOLIDAYS.map((h) => ({
      calendarId: calendar.id,
      name: h.name,
      date: new Date(`${h.date}T00:00:00.000Z`),
    })),
  });
  await prisma.stakeholderLibraryEntry.createMany({
    data: LIBRARY.map((l) => ({ ...l, organizationId: org.id })),
  });

  const project = await prisma.project.create({
    data: {
      organizationId: org.id,
      ownerId: pm.id,
      name: "Annual Partner Conference (demo)",
      description:
        "Two-day partner conference for 300 attendees, including venue, agenda, registration and marketing.",
      type: "EVENT_CONFERENCE",
      scale: "MEDIUM",
      calendarId: calendar.id,
      status: "PLANNING",
      wizardStep: 4,
    },
  });

  // The plan: the built-in template, clean (checked inside demoPlan).
  const plan = demoPlan();
  const wsId = new Map<string, string>();
  for (const [i, w] of plan.workstreams.entries())
    wsId.set(
      w.id,
      (
        await prisma.workstream.create({
          data: {
            projectId: project.id,
            name: w.name,
            description: w.description || null,
            order: i,
          },
        })
      ).id
    );
  const actId = new Map<string, string>();
  for (const [i, a] of plan.activities.entries())
    actId.set(
      a.id,
      (
        await prisma.activity.create({
          data: {
            projectId: project.id,
            workstreamId: wsId.get(a.workstreamId)!,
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
          },
        })
      ).id
    );
  for (const a of plan.activities)
    if (a.parentId)
      await prisma.activity.update({
        where: { id: actId.get(a.id)! },
        data: { parentId: actId.get(a.parentId)! },
      });
  await prisma.dependency.createMany({
    data: plan.activities.flatMap((a) =>
      a.dependencies.map((d) => ({
        projectId: project.id,
        successorId: actId.get(a.id)!,
        predecessorId: actId.get(d.predecessorId)!,
        type: d.type,
        lagDays: d.lagDays,
      }))
    ),
  });
  await prisma.projectMember.createMany({
    data: [
      { projectId: project.id, userId: pm.id, role: "OWNER" },
      { projectId: project.id, userId: member.id, role: "CONTRIBUTOR" },
    ],
  });
  await prisma.auditLog.create({
    data: {
      organizationId: org.id,
      userId: admin.id,
      entityType: "Organization",
      entityId: org.id,
      action: "CREATE",
      after: { name: org.name, seeded: true },
    },
  });
  console.log(
    `Seeded "${DEMO_ORG_NAME}". Logins: admin@/pm@/member@/viewer@demo.test, password ${PASSWORD}`
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
