import "dotenv/config";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { expect, request as pwRequest, test, type Browser, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import { XMLParser } from "fast-xml-parser";
import { seedPlan } from "../helpers/seed-plan";
import { parsePdf } from "../helpers/pdf-text";
import { parsePptx } from "../helpers/pptx-text";
import { uniqueTag } from "../helpers/unique-tag";

/**
 * Exports in a real browser: each format is downloaded from the Exports tab and opened with a parser (Excel,
 * PDF, PowerPoint, MS Project XML, CSV), the file names follow the agreed pattern, and access is enforced: a
 * viewer can download, a user who is not on the project gets "not found", and someone not signed in is sent to
 * the login page. The dev server's clock is fixed at 2027-04-12 (see playwright.config.ts).
 */
// The two tests download many files from the dev server (which compiles routes on first use): one after the other.
test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const tag = uniqueTag();
const projectNames: string[] = [];
const TODAY = "2027-04-12";

test.afterAll(async () => {
  if (projectNames.length)
    await prisma.project.deleteMany({ where: { name: { in: projectNames } } });
  await prisma.$disconnect();
});

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo1234!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

async function asUser(browser: Browser, email: string) {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  await login(page, email);
  return { page, context };
}

async function readyProject() {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "pm@demo.test" } });
  const viewer = await prisma.user.findUniqueOrThrow({ where: { email: "viewer@demo.test" } });
  const name = `E2E Export ${tag}`;
  projectNames.push(name);
  const p = await prisma.project.create({
    data: {
      organizationId: owner.organizationId!,
      ownerId: owner.id,
      name,
      description: "A two-day company conference for 300 employees.",
      type: "PRODUCT_LAUNCH", // not an event type: a plain finish date baselines without event dates
      scale: "MEDIUM",
      status: "PLANNING",
      wizardStep: 7,
      startDate: new Date("2027-03-07T00:00:00Z"),
      finishDate: new Date("2028-12-30T00:00:00Z"),
    },
  });
  await prisma.projectMember.createMany({
    data: [
      { projectId: p.id, userId: owner.id, role: "OWNER" },
      { projectId: p.id, userId: viewer.id, role: "VIEWER" },
    ],
  });
  await seedPlan(prisma, p.id);
  await prisma.stakeholder.createMany({
    data: [
      {
        projectId: p.id,
        name: "Project Sponsor",
        roleTitle: "Sponsor",
        power: 5,
        interest: 5,
        attitude: "SUPPORTER" as const,
      },
      {
        projectId: p.id,
        name: "Venue Manager",
        roleTitle: "Venue",
        power: 3,
        interest: 4,
        attitude: "NEUTRAL" as const,
      },
    ],
  });
  const [sponsor, venue] = await prisma.stakeholder.findMany({
    where: { projectId: p.id },
    orderBy: { createdAt: "asc" },
  });
  const acts = await prisma.activity.findMany({ where: { projectId: p.id } });
  const parents = new Set(acts.map((a) => a.parentId).filter(Boolean));
  await prisma.raciAssignment.createMany({
    data: acts
      .filter((a) => !parents.has(a.id))
      .flatMap((a) => [
        {
          projectId: p.id,
          activityId: a.id,
          stakeholderId: sponsor.id,
          role: "ACCOUNTABLE" as const,
        },
        {
          projectId: p.id,
          activityId: a.id,
          stakeholderId: venue.id,
          role: "RESPONSIBLE" as const,
        },
      ]),
  });
  await prisma.activity.updateMany({
    where: { projectId: p.id, isGate: true },
    data: { approverStakeholderId: sponsor.id },
  });
  return { id: p.id, name };
}

async function baselineThroughTheUi(page: Page, id: string) {
  await page.goto(`/projects/${id}/wizard/7`);
  await page.getByRole("tab", { name: /Milestones and gates/ }).click();
  await expect(page.getByTestId("blocker")).toHaveCount(0);
  await page.getByTestId("approve-button").click();
  await page.getByRole("button", { name: "Yes, set the baseline" }).click();
  await page.waitForURL(`**/projects/${id}`);
}

/**
 * Clicks a download link and reads the file. The dev server compiles routes on first use and can cancel a
 * download that is in flight while another test's page is being compiled, so a cancelled download is retried.
 */
async function download(page: Page, testId: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      const [d] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId(testId).click(),
      ]);
      const path = await d.path();
      return { name: d.suggestedFilename(), bytes: await readFile(path) };
    } catch (e) {
      if (attempt >= 3 || !/canceled|cancelled/i.test(String(e))) throw e;
    }
  }
}

test("every export downloads, has the agreed file name, and opens with a parser", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { id, name } = await readyProject();
  const slug = `E2E-Export-${tag}`;
  const pm = await asUser(browser, "pm@demo.test");
  try {
    await baselineThroughTheUi(pm.page, id);
    await pm.page.goto(`/projects/${id}/exports`);
    await expect(pm.page.getByTestId("export-list")).toBeVisible();
    const file = (type: string, ext: string) => `${slug}_${type}_${TODAY}_baseline-v1.${ext}`;

    // Excel
    const xlsx = await download(pm.page, "export-excel");
    expect(xlsx.name).toBe(file("excel", "xlsx"));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.bytes as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "About",
      "Timeline",
      "WBS & Schedule",
      "Stakeholders",
      "RACI",
      "Risks",
      "Communication Plan",
      "Milestones",
      "Change Log",
    ]);
    const acts = await prisma.activity.count({ where: { projectId: id } });
    // The header, every activity, and the contingency carried at the end of the project when there is one.
    const sheet = wb.getWorksheet("WBS & Schedule")!;
    const bufferLine = String(sheet.getRow(sheet.rowCount).getCell(2).value).startsWith(
      "Project contingency buffer"
    )
      ? 1
      : 0;
    expect(sheet.rowCount).toBe(acts + 1 + bufferLine);
    expect(String(wb.getWorksheet("About")!.getRow(1).getCell(2).value)).toBe(name);

    // PDF
    const pdf = await download(pm.page, "export-pdf");
    expect(pdf.name).toBe(file("plan", "pdf"));
    const parsedPdf = await parsePdf(pdf.bytes);
    expect(parsedPdf.pages[0]).toContain(name);
    expect(parsedPdf.pages[0]).toContain("Version 1");
    expect(parsedPdf.pages[0]).toContain(TODAY);
    expect(parsedPdf.text).toContain("Change log");

    // PowerPoint
    const pptx = await download(pm.page, "export-pptx");
    expect(pptx.name).toBe(file("status-deck", "pptx"));
    const deck = await parsePptx(pptx.bytes);
    expect(deck.slides).toHaveLength(8);
    expect(deck.slides[0]).toContain("Baseline version: v1");
    expect(deck.slides[0]).toContain(`Export date: ${TODAY}`);

    // MS Project XML
    const xml = await download(pm.page, "export-msproject");
    expect(xml.name).toBe(file("msproject", "xml"));
    const project = new XMLParser({
      ignoreAttributes: false,
      parseTagValue: false,
      isArray: (n) => ["Task", "WeekDay"].includes(n),
    }).parse(xml.bytes.toString("utf8")).Project;
    expect(project["@_xmlns"]).toBe("http://schemas.microsoft.com/project");
    expect(project.Tasks.Task.length).toBeGreaterThan(acts);
    const weekend = (
      project.Calendars.Calendar.WeekDays.WeekDay as { DayType: string; DayWorking: string }[]
    )
      .filter((d) => d.DayWorking === "0")
      .map((d) => d.DayType)
      .sort();
    expect(weekend).toEqual(["6", "7"]);

    // CSV
    // The Arabic copy of each table is marked with the letter Arabic is abbreviated to, and named in full for a screen
    // reader (the link used to show a letter of the article, which means nothing).
    const arabicCsv = pm.page.getByTestId("export-csv-schedule-ar");
    await expect(arabicCsv).toHaveText("ع");
    await expect(arabicCsv).toHaveAttribute("aria-label", /Arabic/);
    const csv = await download(pm.page, "export-csv-schedule");
    expect(csv.name).toBe(file("csv-schedule", "csv"));
    const rows = parse(csv.bytes.toString("utf8"), { bom: true }) as string[][];
    // The header, every activity, the buffer carried at the end of the project when there is one, and the contingency
    // sentence as the last line (the same sentence as the Timeline's).
    const csvNames = rows.map((r) => String(r[1] ?? ""));
    const csvBuffer = csvNames.some((n) => n.startsWith("Project contingency buffer")) ? 1 : 0;
    expect(csvNames.at(-1)!.startsWith("Contingency buffer: ")).toBe(true);
    expect(rows).toHaveLength(acts + 2 + csvBuffer);
    const changes = await download(pm.page, "export-csv-changes");
    expect(changes.name).toBe(file("csv-changes", "csv"));
    expect((parse(changes.bytes.toString("utf8"), { bom: true }) as string[][])[0]).toContain(
      "Status"
    );

    // Every download is in the audit log.
    expect(await prisma.auditLog.count({ where: { entityType: "Export", entityId: id } })).toBe(6);
  } finally {
    await pm.context.close();
  }
});

test("a viewer can download, a user who is not on the project gets not found, and a signed-out visitor goes to the login page", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const { id } = await readyProject();
  const pm = await asUser(browser, "pm@demo.test");
  const viewer = await asUser(browser, "viewer@demo.test");
  const outsider = await asUser(browser, "member@demo.test");
  try {
    await baselineThroughTheUi(pm.page, id);

    await viewer.page.goto(`/projects/${id}/exports`);
    const x = await download(viewer.page, "export-excel");
    expect(x.name).toMatch(/_excel_2027-04-12_baseline-v1\.xlsx$/);
    expect(x.bytes.length).toBeGreaterThan(1000);

    // Arabic: a link on the page, a file with "-ar" in its name, an unknown language is refused, an outsider still gets "not found".
    await expect(viewer.page.getByTestId("export-excel-ar")).toBeVisible();
    const ar = await viewer.page.request.get(`/api/projects/${id}/export/excel?lang=ar`);
    expect(ar.status()).toBe(200);
    expect(ar.headers()["content-disposition"]).toContain("_excel-ar_");
    const arPdf = await viewer.page.request.get(`/api/projects/${id}/export/pdf?lang=ar`);
    expect(arPdf.status()).toBe(200);
    expect((await arPdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    expect(arPdf.headers()["content-disposition"]).toContain("_plan-ar_");
    expect(
      (await viewer.page.request.get(`/api/projects/${id}/export/excel?lang=fr`)).status()
    ).toBe(400);
    expect(
      (await outsider.page.request.get(`/api/projects/${id}/export/excel?lang=ar`)).status()
    ).toBe(404);

    // Not on the project: the page and every file are "not found", the same as a project that does not exist.
    const page404 = await outsider.page.goto(`/projects/${id}/exports`);
    expect(page404?.status()).toBe(404);
    for (const f of ["excel", "pdf", "pptx", "msproject", "csv"]) {
      const res = await outsider.page.request.get(`/api/projects/${id}/export/${f}`);
      expect(res.status(), f).toBe(404);
      expect((await res.body()).length).toBeLessThan(200);
    }
    expect(
      (await outsider.page.request.get(`/api/projects/does-not-exist/export/excel`)).status()
    ).toBe(404);
    expect((await outsider.page.request.get(`/api/projects/${id}/export/exe`)).status()).toBe(404);
    // A person with access who asks for a table that does not exist is told so; this one has none, so it is not found.
    expect(
      (await outsider.page.request.get(`/api/projects/${id}/export/csv?table=../secrets`)).status()
    ).toBe(404);
    expect(
      (await pm.page.request.get(`/api/projects/${id}/export/csv?table=../secrets`)).status()
    ).toBe(400);

    // Signed out: sent to the login page, no file.
    const anon = await pwRequest.newContext({ baseURL });
    const res = await anon.get(`/api/projects/${id}/export/excel`);
    expect(res.url()).toContain("/login");
    expect(res.headers()["content-type"] ?? "").not.toContain("spreadsheet");
    await anon.dispose();

    // The headers: a download, never cached, never sniffed.
    const ok = await pm.page.request.get(`/api/projects/${id}/export/excel`);
    expect(ok.headers()["content-disposition"]).toMatch(
      /^attachment; filename="[^"]+\.xlsx"; filename\*=UTF-8''/
    );
    expect(ok.headers()["cache-control"]).toContain("no-store");
    expect(ok.headers()["x-content-type-options"]).toBe("nosniff");
  } finally {
    await pm.context.close();
    await viewer.context.close();
    await outsider.context.close();
  }
});
