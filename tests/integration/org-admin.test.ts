import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { ForbiddenError } from "@/lib/auth/permissions";
import {
  completeOnboarding,
  getOrgSettings,
  setOrgLogo,
  SettingsValidationError,
  updateOrgSettings,
} from "@/server/org-settings";
import {
  addHoliday,
  CalendarValidationError,
  createCalendar,
  deleteCalendar,
  listCalendars,
  removeHoliday,
  updateCalendar,
} from "@/server/calendars";

const tag = `oa${Date.now()}`;
let A: Actor;
let B: Actor;
let pmA: Actor;
const orgIds: string[] = [];

async function mk(label: string) {
  const { organization, user } = await signupOrganization({
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    organizationName: `${label} ${tag}`,
  });
  orgIds.push(organization.id);
  return {
    userId: user.id,
    organizationId: organization.id,
    role: "ORG_ADMIN" as const,
  } as Actor;
}

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString("base64")}`;

beforeAll(async () => {
  A = await mk("oaa");
  B = await mk("oab");
  const { user } = await createOrgUser(A, {
    name: "pm",
    email: `oapm-${tag}@example.test`,
    password: "password123",
    role: "PROJECT_MANAGER",
  });
  pmA = { userId: user.id, organizationId: A.organizationId, role: "PROJECT_MANAGER" };
});

afterAll(async () => {
  for (const id of orgIds) await prisma.organization.delete({ where: { id } }).catch(() => {});
  await prisma.$disconnect();
});

describe("organization settings", () => {
  it("a new organization starts with quadrant threshold 4 and onboarding pending", async () => {
    const s = await getOrgSettings(A);
    expect(s.quadrantThreshold).toBe(4);
    expect(s.onboardingCompletedAt).toBeNull();
  });
  it("an Org Admin can change the threshold; it is audited with before and after", async () => {
    await updateOrgSettings(A, { name: "Renamed", defaultCurrency: "SAR", quadrantThreshold: 3 });
    const s = await getOrgSettings(A);
    expect(s).toMatchObject({ name: "Renamed", defaultCurrency: "SAR", quadrantThreshold: 3 });
    const log = await prisma.auditLog.findFirst({
      where: { organizationId: A.organizationId, entityType: "Organization", action: "UPDATE" },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.before).toMatchObject({ quadrantThreshold: 4 });
    expect(log?.after).toMatchObject({ quadrantThreshold: 3 });
  });
  it("rejects out-of-range thresholds and unknown currencies", async () => {
    for (const quadrantThreshold of [1, 6, 2.5])
      await expect(
        updateOrgSettings(A, { name: "x", defaultCurrency: "USD", quadrantThreshold })
      ).rejects.toBeInstanceOf(SettingsValidationError);
    await expect(
      updateOrgSettings(A, { name: "x", defaultCurrency: "ZZZ" as "USD", quadrantThreshold: 4 })
    ).rejects.toBeInstanceOf(SettingsValidationError);
  });
  it("a Project Manager cannot change settings, logo or onboarding", async () => {
    const input = { name: "hijack", defaultCurrency: "USD" as const, quadrantThreshold: 2 };
    await expect(updateOrgSettings(pmA, input)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setOrgLogo(pmA, PNG)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(completeOnboarding(pmA)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getOrgSettings(A)).name).toBe("Renamed");
  });
  it("settings are per organization", async () => {
    expect((await getOrgSettings(B)).quadrantThreshold).toBe(4);
    expect((await getOrgSettings(B)).name).not.toBe("Renamed");
  });
  it("logo: valid image stored, bad ones rejected, image bytes never written to the audit log", async () => {
    await expect(setOrgLogo(A, "data:image/svg+xml;base64,PHN2Zy8+")).rejects.toBeInstanceOf(
      SettingsValidationError
    );
    await setOrgLogo(A, PNG);
    expect((await getOrgSettings(A)).logoUrl).toBe(PNG);
    const logs = await prisma.auditLog.findMany({ where: { organizationId: A.organizationId } });
    expect(JSON.stringify(logs)).not.toContain("iVBORw");
    expect(JSON.stringify(logs)).not.toContain(PNG.split(",")[1]);
    await setOrgLogo(A, null);
    expect((await getOrgSettings(A)).logoUrl).toBeNull();
  });
  it("onboarding can be skipped, is idempotent and audited once", async () => {
    await completeOnboarding(A);
    const first = (await getOrgSettings(A)).onboardingCompletedAt;
    expect(first).not.toBeNull();
    await completeOnboarding(A);
    expect((await getOrgSettings(A)).onboardingCompletedAt).toEqual(first);
    const n = await prisma.auditLog.count({
      where: {
        organizationId: A.organizationId,
        entityType: "Organization",
        after: { path: ["onboardingCompleted"], equals: true },
      },
    });
    expect(n).toBe(1);
  });
});

describe("calendars and holidays", () => {
  it("a new organization has the default Sun-Thu calendar (Fri+Sat weekend)", async () => {
    const [cal] = await listCalendars(A);
    expect(cal.weekendDays).toEqual([5, 6]);
  });
  it("creates, edits and audits a calendar; weekend days are de-duplicated and sorted", async () => {
    const cal = await createCalendar(A, { name: "Mon-Fri", weekendDays: [6, 0, 6] });
    expect(cal.weekendDays).toEqual([0, 6]);
    const upd = await updateCalendar(A, cal.id, { name: "Mon-Fri+", weekendDays: [0, 6] });
    expect(upd.name).toBe("Mon-Fri+");
    expect(
      await prisma.auditLog.count({ where: { entityType: "Calendar", entityId: cal.id } })
    ).toBe(2);
  });
  it("rejects a week with no working day and bad weekday numbers", async () => {
    await expect(
      createCalendar(A, { name: "Never", weekendDays: [0, 1, 2, 3, 4, 5, 6] })
    ).rejects.toBeInstanceOf(CalendarValidationError);
    await expect(createCalendar(A, { name: "Bad", weekendDays: [7] })).rejects.toBeInstanceOf(
      CalendarValidationError
    );
  });
  it("adds and removes holidays; rejects bad and duplicate dates", async () => {
    const cal = await createCalendar(A, { name: "Holidays", weekendDays: [5, 6] });
    const h = await addHoliday(A, cal.id, { name: "National Day", date: "2027-09-23" });
    expect(h.date.toISOString()).toBe("2027-09-23T00:00:00.000Z");
    await expect(
      addHoliday(A, cal.id, { name: "Again", date: "2027-09-23" })
    ).rejects.toBeInstanceOf(CalendarValidationError);
    await expect(
      addHoliday(A, cal.id, { name: "Fake", date: "2027-02-30" })
    ).rejects.toBeInstanceOf(CalendarValidationError);
    await addHoliday(A, cal.id, { name: "Company retreat", date: "2027-10-05", isBlackout: true });
    const listed = (await listCalendars(A)).find((c) => c.id === cal.id)!;
    expect(listed.holidays.map((x) => [x.name, x.isBlackout])).toEqual([
      ["National Day", false],
      ["Company retreat", true],
    ]);
    await removeHoliday(A, h.id);
    expect((await listCalendars(A)).find((c) => c.id === cal.id)!.holidays).toHaveLength(1);
  });
  it("another organization cannot see, edit, delete or add holidays to this calendar", async () => {
    const cal = await createCalendar(A, { name: "Private", weekendDays: [5, 6] });
    const h = await addHoliday(A, cal.id, { name: "Secret day", date: "2027-01-02" });
    expect((await listCalendars(B)).some((c) => c.id === cal.id)).toBe(false);
    await expect(updateCalendar(B, cal.id, { name: "x", weekendDays: [5] })).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(deleteCalendar(B, cal.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(addHoliday(B, cal.id, { name: "x", date: "2027-03-03" })).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(removeHoliday(B, h.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prisma.holiday.count({ where: { id: h.id } })).toBe(1);
  });
  it("a Project Manager cannot manage calendars", async () => {
    await expect(createCalendar(pmA, { name: "x", weekendDays: [5] })).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(listCalendars(pmA)).rejects.toBeInstanceOf(ForbiddenError);
  });
  it("cannot delete the last calendar or one that a project uses", async () => {
    const [only] = await listCalendars(B);
    await expect(deleteCalendar(B, only.id)).rejects.toThrow(/at least one calendar/);
    const extra = await createCalendar(B, { name: "Extra", weekendDays: [5, 6] });
    const owner = await prisma.user.findFirstOrThrow({
      where: { organizationId: B.organizationId },
    });
    await prisma.project.create({
      data: {
        organizationId: B.organizationId,
        ownerId: owner.id,
        name: "Uses calendar",
        description: "d",
        type: "CUSTOM",
        calendarId: extra.id,
      },
    });
    await expect(deleteCalendar(B, extra.id)).rejects.toThrow(/project/);
  });
});
