import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import { prisma } from "@/lib/db/prisma";
import { createOrgUser, signupOrganization, type Actor } from "@/server/accounts";
import { createProjectFromIntake, generatePlan, type IntakeInput } from "@/server/wizard";
import { saveStakeholders } from "@/server/stakeholders";
import { generateRaci } from "@/server/governance";
import { commitSchedule, saveTimeline } from "@/server/schedule";
import { approveAndBaseline } from "@/server/baseline";
import {
  approveChangeRequest,
  loadChangeControl,
  raiseChangeRequest,
  rejectChangeRequest,
  withdrawChangeRequest,
} from "@/server/change-control";
import { ExportError, createExport, loadExportModel } from "@/server/exports";
import { ForbiddenError } from "@/lib/auth/permissions";
import { resetRateLimits } from "@/lib/ai/rate-limit";
import { AIConfigError } from "@/lib/ai/errors";
import { fixToday, resetClock } from "@/lib/clock";
import { FORMULA_START } from "@/lib/exports/sanitize";
import type { ChangeOp } from "@/lib/change/ops";
import type { StakeholderRowInput } from "@/lib/stakeholders/model";
import { XMLParser } from "fast-xml-parser";
import { DANGEROUS } from "../helpers/export-model";
import { parsePdf } from "../helpers/pdf-text";
import { parsePptx } from "../helpers/pptx-text";

const tag = `ex${Date.now()}`;
const orgIds: string[] = [];
let admin: Actor;
let pm: Actor;
let member: Actor;
let viewer: Actor;
let stranger: Actor;
let B: Actor;
let projectId = "";
let bProjectId = "";
const TODAY = "2027-03-07";
const B_NAME = `ZZ-Secret-Project-of-B ${tag}`;

const intake = (name: string): IntakeInput => ({
  name,
  description: "Two-day company conference for 300 employees with venue, agenda and registration.",
  type: "PRODUCT_LAUNCH", // a non-event type: a plain finish date needs no event dates to baseline
  currency: "USD",
  scale: "MEDIUM",
  pmPosition: "Project Manager",
});
const sh = (id: string, name: string): StakeholderRowInput => ({
  id,
  name,
  roleTitle: "Role",
  isExternal: false,
  power: 5,
  interest: 5,
  attitude: "SUPPORTER",
  concerns: "",
  engagementStrategy: "",
  linkedUserId: null,
  contactEmail: null,
});
async function signup(label: string): Promise<Actor> {
  const { organization, user } = await signupOrganization({
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    organizationName: `${label} ${tag}`,
  });
  orgIds.push(organization.id);
  return { userId: user.id, organizationId: organization.id, role: "ORG_ADMIN" };
}
async function addUser(by: Actor, label: string, role: "PROJECT_MANAGER" | "TEAM_MEMBER") {
  const { user } = await createOrgUser(by, {
    name: label,
    email: `${label}-${tag}@example.test`,
    password: "password123",
    role,
  });
  return { userId: user.id, organizationId: by.organizationId, role } as Actor;
}

async function baselined(owner: Actor, name: string) {
  resetRateLimits();
  const id = (await createProjectFromIntake(owner, intake(name))).id;
  await generatePlan(owner, id);
  await saveStakeholders(owner, id, [sh("new-1", "Project Sponsor"), sh("new-2", "Venue Manager")]);
  await saveTimeline(owner, id, {
    startDate: "2027-03-07",
    finishDate: "2027-12-30",
    calendarId: null,
    bufferPct: 10,
    basis: "MOST_LIKELY",
  });
  await generateRaci(owner, id);
  await commitSchedule(owner, id);
  await approveAndBaseline(owner, id);
  return id;
}

const addOp = (ws: string, id: string, name: string): ChangeOp => ({
  op: "ADD_ACTIVITY",
  id,
  workstreamId: ws,
  parentId: null,
  name,
  description: "",
  deliverable: "",
  processGroup: "EXECUTING",
  duration: 2,
  isMilestone: false,
  isGate: false,
  ownerRole: "",
  approverStakeholderId: null,
  dependencies: [],
});

async function workbookOf(actor: Actor, id = projectId) {
  const file = await createExport(actor, id, "excel");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.body as unknown as ExcelJS.Buffer);
  return { wb, file };
}
const csvOf = async (actor: Actor, table?: string, id = projectId) => {
  const file = await createExport(actor, id, "csv", { table });
  return { file, rows: parse(file.body.toString("utf8"), { bom: true }) as string[][] };
};

beforeAll(async () => {
  fixToday(TODAY);
  admin = await signup("exa");
  B = await signup("exb");
  pm = await addUser(admin, "expm", "PROJECT_MANAGER");
  member = await addUser(admin, "exmem", "TEAM_MEMBER");
  viewer = await addUser(admin, "exview", "TEAM_MEMBER");
  stranger = await addUser(admin, "exstr", "TEAM_MEMBER");
  projectId = await baselined(pm, `Export Conference ${tag}`);
  await prisma.projectMember.createMany({
    data: [
      { projectId, userId: member.userId, role: "CONTRIBUTOR" },
      { projectId, userId: viewer.userId, role: "VIEWER" },
    ],
  });
  bProjectId = await baselined(B, B_NAME);

  // Typed by a person: names that would run as formulas in a spreadsheet.
  const acts = await prisma.activity.findMany({
    where: { projectId, isMilestone: false, standardKey: null },
    orderBy: { order: "asc" },
    take: 2,
  });
  await prisma.activity.update({ where: { id: acts[0].id }, data: { name: DANGEROUS.equals } });
  await prisma.activity.update({
    where: { id: acts[1].id },
    data: { startNoEarlierThan: new Date("2027-05-02T00:00:00.000Z") },
  });
  await prisma.stakeholder.updateMany({
    where: { projectId, name: "Venue Manager" },
    data: { name: DANGEROUS.at },
  });

  // A link with a type and a lag, and a blackout day, for the MS Project file.
  const dep = await prisma.dependency.findFirstOrThrow({ where: { projectId } });
  await prisma.dependency.update({ where: { id: dep.id }, data: { type: "SS", lagDays: 2 } });
  const cal = await prisma.calendar.findFirstOrThrow({
    where: { organizationId: pm.organizationId },
  });
  await prisma.holiday.create({
    data: {
      calendarId: cal.id,
      projectId,
      name: "Office closed",
      date: new Date("2029-01-03T00:00:00Z"),
      isBlackout: true,
    },
  });

  // Four change requests: approved, rejected, withdrawn, pending.
  const ws = (await loadChangeControl(pm, projectId)).form.workstreams[0].id;
  const raise = (n: number, title: string) =>
    raiseChangeRequest(pm, projectId, {
      title,
      reason: "The client asked for this to be added.",
      operations: [addOp(ws, `new-${n}`, `Extra ${n}`)],
    });
  const r1 = await raise(1, DANGEROUS.equals);
  const r2 = await raise(2, "Add a gala dinner");
  const r3 = await raise(3, "Add a photo booth");
  await raise(4, "Add a sponsor briefing");
  const hash = (await loadChangeControl(admin, projectId)).requests.find(
    (r) => r.number === 1
  )!.impactHash;
  await approveChangeRequest(admin, projectId, r1.id, { impactHash: hash });
  await rejectChangeRequest(admin, projectId, r2.id, { comment: "Out of budget for this event." });
  await withdrawChangeRequest(pm, projectId, r3.id);
});

afterEach(() => fixToday(TODAY));

afterAll(async () => {
  resetClock();
  for (const id of orgIds) {
    await prisma.project.deleteMany({ where: { organizationId: id } });
    await prisma.organization.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe("who can export", () => {
  it("anyone with access to the project can: the owner, an admin, a contributor and a viewer", async () => {
    for (const who of [pm, admin, member, viewer]) {
      const f = await createExport(who, projectId, "excel");
      expect(f.body.length).toBeGreaterThan(1000);
    }
  });

  it("people without access, other organizations and unknown projects get the same refusal", async () => {
    for (const who of [stranger, B])
      await expect(createExport(who, projectId, "excel")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createExport(pm, "does-not-exist", "excel")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(createExport(pm, bProjectId, "csv")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(loadExportModel(B, projectId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a refused export is not audited, a successful one is", async () => {
    const before = await prisma.auditLog.count({
      where: { entityType: "Export", entityId: projectId },
    });
    await createExport(stranger, projectId, "excel").catch(() => null);
    expect(
      await prisma.auditLog.count({ where: { entityType: "Export", entityId: projectId } })
    ).toBe(before);
    const f = await createExport(viewer, projectId, "excel");
    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Export", entityId: projectId, userId: viewer.userId },
      orderBy: { createdAt: "desc" },
    });
    expect(entry.action).toBe("CREATE");
    expect(entry.after).toMatchObject({
      format: "excel",
      fileName: f.fileName,
      baselineVersion: 2,
    });
  });

  it("another organization's data never appears in an export", async () => {
    const { wb } = await workbookOf(admin);
    const csvs = await Promise.all(
      ["schedule", "stakeholders", "raci", "risks", "comms", "milestones", "changes"].map((t) =>
        csvOf(admin, t)
      )
    );
    const text: string[] = [];
    for (const ws of wb.worksheets)
      ws.eachRow((r) => r.eachCell((c) => text.push(String(c.value ?? ""))));
    for (const c of csvs) text.push(...c.rows.flat());
    expect(text.some((s) => s.includes("ZZ-Secret"))).toBe(false);
    // B's own export has B's project, and nothing of A's.
    const b = await createExport(B, bProjectId, "excel");
    const bwb = new ExcelJS.Workbook();
    await bwb.xlsx.load(b.body as unknown as ExcelJS.Buffer);
    const bText: string[] = [];
    for (const ws of bwb.worksheets)
      ws.eachRow((r) => r.eachCell((c) => bText.push(String(c.value ?? ""))));
    expect(bText.some((s) => s.includes(B_NAME))).toBe(true);
    expect(bText.some((s) => s.includes("Export Conference"))).toBe(false);
  });
});

describe("file names", () => {
  it("is <project name>_<export type>_<date>_baseline-v<N>.<ext>, with the clock's date", async () => {
    const x = await createExport(pm, projectId, "excel");
    expect(x.fileName).toBe(`Export-Conference-${tag}_excel_2027-03-07_baseline-v2.xlsx`);
    const c = await createExport(pm, projectId, "csv", { table: "risks" });
    expect(c.fileName).toBe(`Export-Conference-${tag}_csv-risks_2027-03-07_baseline-v2.csv`);
    fixToday("2027-09-30");
    expect((await createExport(pm, projectId, "excel")).fileName).toContain("_2027-09-30_");
  });

  it("says no-baseline for a project that has none", async () => {
    resetRateLimits();
    const draft = (await createProjectFromIntake(pm, intake(`Not baselined ${tag}`))).id;
    await generatePlan(pm, draft);
    const f = await createExport(pm, draft, "excel");
    expect(f.fileName).toBe(`Not-baselined-${tag}_excel_2027-03-07_no-baseline.xlsx`);
  });
});

describe("what the files contain", () => {
  it("the Excel workbook has every activity, the baseline dates, predecessors and the constraint", async () => {
    const { wb } = await workbookOf(pm);
    const ws = wb.getWorksheet("WBS & Schedule")!;
    const header = ws.getRow(1).values as string[];
    const col = (n: string) => header.indexOf(n);
    const dbActs = await prisma.activity.findMany({
      where: { projectId },
      include: { predecessors: true },
    });
    // Every activity, then the contingency carried at the end of the project when there is one (a line of its own).
    const bufferLine = String(ws.getRow(ws.rowCount).getCell(2).value).startsWith(
      "Project contingency buffer"
    )
      ? 1
      : 0;
    expect(ws.rowCount - 1 - bufferLine).toBe(dbActs.length);
    const byCode = new Map<string, ExcelJS.Row>();
    ws.eachRow((r, n) => n > 1 && byCode.set(String(r.getCell(1).value), r));
    for (const a of dbActs) {
      const r = byCode.get(a.wbsCode)!;
      expect(r, a.wbsCode).toBeDefined();
      const bs = r.getCell(col("Baseline start")).value;
      expect((bs as Date).toISOString().slice(0, 10)).toBe(
        a.baselineStart!.toISOString().slice(0, 10)
      );
      const planned = r.getCell(col("Planned finish")).value as Date;
      expect(planned.toISOString().slice(0, 10)).toBe(a.plannedFinish!.toISOString().slice(0, 10));
      const preds = String(r.getCell(col("Predecessors")).value ?? "");
      expect(preds ? preds.split(", ").length : 0).toBe(a.predecessors.length);
    }
    const withSnet = dbActs.find((a) => a.startNoEarlierThan)!;
    expect(
      (
        byCode.get(withSnet.wbsCode)!.getCell(col("Start no earlier than")).value as Date
      ).toISOString()
    ).toContain("2027-05-02");
  });

  it("the Change Log sheet has all four requests with their statuses; the baseline created is recorded", async () => {
    const { wb } = await workbookOf(pm);
    const ws = wb.getWorksheet("Change Log")!;
    const h = ws.getRow(1).values as string[];
    const rows = [2, 3, 4, 5].map((n) => ({
      status: ws.getRow(n).getCell(h.indexOf("Status")).value,
      version: ws.getRow(n).getCell(h.indexOf("Baseline version created")).value,
      by: ws.getRow(n).getCell(h.indexOf("Raised by")).value,
    }));
    expect(rows.map((r) => r.status)).toEqual(["Approved", "Rejected", "Withdrawn", "Pending"]);
    expect(rows[0].version).toBe(2);
    expect(rows[1].version ?? null).toBeNull();
    expect(rows.every((r) => r.by)).toBe(true);
    expect(ws.rowCount).toBe(5);
  });

  it("CSV: the schedule and each other table", async () => {
    const schedule = await csvOf(pm);
    const dbCount = await prisma.activity.count({ where: { projectId } });
    // The header, every activity, the contingency carried at the end of the project when there is one (a line with
    // dates), and the contingency sentence as the last line.
    const names = schedule.rows.map((r) => String(r[1] ?? ""));
    const bufferLine = names.some((n) => n.startsWith("Project contingency buffer")) ? 1 : 0;
    expect(names.at(-1)!.startsWith("Contingency buffer: ")).toBe(true);
    expect(names.at(-1)).toMatch(/working days? of contingency/);
    expect(schedule.rows).toHaveLength(dbCount + 2 + bufferLine);
    const changes = await csvOf(pm, "changes");
    expect(changes.rows).toHaveLength(5);
    expect(changes.rows.slice(1).map((r) => r[changes.rows[0].indexOf("Status")])).toEqual([
      "Approved",
      "Rejected",
      "Withdrawn",
      "Pending",
    ]);
    for (const t of ["stakeholders", "raci", "risks", "comms", "milestones"]) {
      const { rows } = await csvOf(pm, t);
      // Risks and the communication plan were never generated for this project: header only.
      if (["stakeholders", "raci", "milestones"].includes(t))
        expect(rows.length).toBeGreaterThan(1);
      for (const r of rows) expect(r).toHaveLength(rows[0].length);
    }
    await expect(
      createExport(pm, projectId, "csv", { table: "../secrets" })
    ).rejects.toBeInstanceOf(ExportError);
  });

  it("FORMULA INJECTION: names a person typed come out as text in both formats", async () => {
    const { wb } = await workbookOf(pm);
    let seen = 0;
    for (const ws of wb.worksheets)
      ws.eachRow((r) =>
        r.eachCell((c) => {
          expect(c.type).not.toBe(ExcelJS.ValueType.Formula);
          if (typeof c.value === "string") {
            expect(FORMULA_START.test(c.value), `${ws.name}!${c.address}`).toBe(false);
            if (c.value === `'${DANGEROUS.equals}` || c.value === `'${DANGEROUS.at}`) seen++;
          }
        })
      );
    // The activity name, the stakeholder name (twice: register and RACI header) and the request title.
    expect(seen).toBeGreaterThanOrEqual(4);
    const { rows } = await csvOf(pm);
    expect(rows.flat().some((s) => s === `'${DANGEROUS.equals}`)).toBe(true);
    for (const t of ["schedule", "stakeholders", "raci", "changes"])
      for (const cell of (await csvOf(pm, t)).rows.flat())
        if (!/^-?\d+(\.\d+)?$/.test(cell)) expect(FORMULA_START.test(cell), cell).toBe(false);
  });

  it("the model knows the pending request, for the status deck's decisions slide", async () => {
    const m = await loadExportModel(pm, projectId);
    expect(m.meta.baselineVersion).toBe(2);
    expect(m.meta.exportDate).toBe(TODAY);
    expect(
      m.decisions.some(
        (d) => d.kind === "CHANGE_REQUEST" && d.text.includes("Add a sponsor briefing")
      )
    ).toBe(true);
    expect(m.changes.map((c) => c.status)).toEqual([
      "APPROVED",
      "REJECTED",
      "WITHDRAWN",
      "PENDING",
    ]);
  });
});

describe("MS Project XML from a real project", () => {
  const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    isArray: (n) => ["Task", "PredecessorLink", "Baseline", "WeekDay", "Exception"].includes(n),
  });

  it("has the calendar, the dependencies with type and lag, the constraint and the baseline of the project", async () => {
    const file = await createExport(viewer, projectId, "msproject");
    expect(file.fileName).toBe(`Export-Conference-${tag}_msproject_2027-03-07_baseline-v2.xml`);
    expect(file.contentType).toContain("application/xml");
    const doc = parser.parse(file.body.toString("utf8")).Project;
    const tasks = doc.Tasks.Task as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    const byWbs = new Map(tasks.map((t) => [t.WBS as string, t]));

    // Friday and Saturday are the weekend; the blackout day is an exception.
    const days = doc.Calendars.Calendar.WeekDays.WeekDay as {
      DayType: string;
      DayWorking: string;
    }[];
    expect(
      days
        .filter((d) => d.DayWorking === "0")
        .map((d) => d.DayType)
        .sort()
    ).toEqual(["6", "7"]);
    const exceptions = [doc.Calendars.Calendar.Exceptions.Exception].flat();
    expect(exceptions.some((e) => String(e.TimePeriod.FromDate).startsWith("2029-01-03"))).toBe(
      true
    );

    const dbActs = await prisma.activity.findMany({
      where: { projectId },
      include: { predecessors: true },
    });
    for (const a of dbActs) {
      const t = byWbs.get(a.wbsCode)!;
      expect(t, a.wbsCode).toBeDefined();
      expect(String(t.Baseline[0].Start).slice(0, 10)).toBe(
        a.baselineStart!.toISOString().slice(0, 10)
      );
      expect(String(t.Baseline[0].Finish).slice(0, 10)).toBe(
        a.baselineFinish!.toISOString().slice(0, 10)
      );
      expect((t.PredecessorLink ?? []).length).toBe(a.predecessors.length);
      if (a.startNoEarlierThan) {
        expect(t.ConstraintType).toBe("4");
        expect(String(t.ConstraintDate).slice(0, 10)).toBe("2027-05-02");
      }
    }
    // The SS+2 link we set in the database arrives as type 3 and a lag of 2 days.
    const dep = await prisma.dependency.findFirstOrThrow({ where: { projectId, type: "SS" } });
    const succ = dbActs.find((a) => a.id === dep.successorId)!;
    const pred = dbActs.find((a) => a.id === dep.predecessorId)!;
    const link = byWbs
      .get(succ.wbsCode)!
      .PredecessorLink.find(
        (l: { PredecessorUID: string }) => l.PredecessorUID === byWbs.get(pred.wbsCode)!.UID
      );
    expect(link).toMatchObject({ Type: "3", LinkLag: "9600", LagFormat: "7" });
    // Nothing is scheduled on a Friday or Saturday.
    for (const t of tasks)
      for (const k of ["Start", "Finish"])
        if (t[k])
          expect([5, 6]).not.toContain(
            new Date(`${String(t[k]).slice(0, 10)}T00:00:00Z`).getUTCDay()
          );
  });

  it("is refused to people without access, and audited when made", async () => {
    await expect(createExport(stranger, projectId, "msproject")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(createExport(B, projectId, "msproject")).rejects.toBeInstanceOf(ForbiddenError);
    const entry = await prisma.auditLog.findFirst({
      where: { entityType: "Export", entityId: projectId, userId: viewer.userId },
      orderBy: { createdAt: "desc" },
    });
    expect(JSON.stringify(entry?.after)).toContain("msproject");
  });
});

describe("PDF plan from a real project", () => {
  it("is a readable PDF with the baseline version and export date, and the approved change request only", async () => {
    const file = await createExport(member, projectId, "pdf");
    expect(file.fileName).toBe(`Export-Conference-${tag}_plan_2027-03-07_baseline-v2.pdf`);
    expect(file.contentType).toBe("application/pdf");
    expect(file.body.subarray(0, 5).toString()).toBe("%PDF-");
    const pdf = await parsePdf(file.body);
    expect(pdf.pages[0]).toContain(`Export Conference ${tag}`);
    expect(pdf.pages[0]).toMatch(/Baseline version\s+Version 2/);
    expect(pdf.pages[0]).toMatch(/Export date\s+2027-03-07/);
    for (const p of pdf.pages) expect(p).toContain("Baseline v2");
    const dbActs = await prisma.activity.findMany({
      where: { projectId, isMilestone: false },
      take: 5,
    });
    for (const a of dbActs) expect(pdf.text).toContain(a.name.slice(0, 20));
    const log = pdf.pages.find((p) => p.includes("Approved change requests"))!;
    expect(log).toContain("creating baseline version 2");
    expect(pdf.text).not.toContain("Add a gala dinner");
    expect(pdf.text).not.toContain("Add a photo booth");
    expect(pdf.text).not.toContain("Add a sponsor briefing");
  }, 90_000);

  it("is refused to people without access", async () => {
    await expect(createExport(stranger, projectId, "pdf")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createExport(B, projectId, "pdf")).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("the deck and a misconfigured AI switch", () => {
  it("AI_DEFAULT_PROVIDER=none in test mode gives the no-AI deck; outside test mode the export is refused, not quietly downgraded", async () => {
    vi.stubEnv("AI_DEFAULT_PROVIDER", "none");
    try {
      const ok = await createExport(admin, projectId, "pptx");
      expect(ok.body.length).toBeGreaterThan(1000);
      // Outside test mode the same switch is an error that the export does not hide.
      vi.stubEnv("VITEST", "");
      vi.stubEnv("APP_E2E", "");
      await expect(createExport(admin, projectId, "pptx")).rejects.toBeInstanceOf(AIConfigError);
      // Formats with no AI part are not affected.
      expect((await createExport(admin, projectId, "excel")).body.length).toBeGreaterThan(1000);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("PowerPoint status deck from a real project", () => {
  it("has eight slides, the baseline version and export date up front, and decisions built from facts", async () => {
    resetRateLimits();
    const file = await createExport(viewer, projectId, "pptx");
    expect(file.fileName).toBe(`Export-Conference-${tag}_status-deck_2027-03-07_baseline-v2.pptx`);
    const pptx = await parsePptx(file.body);
    expect(pptx.slides).toHaveLength(8);
    expect(pptx.slides[0]).toContain(`Export Conference ${tag}`);
    expect(pptx.slides[0]).toContain("Baseline version: v2");
    expect(pptx.slides[0]).toContain("Export date: 2027-03-07");
    for (const sl of pptx.slides.slice(1)) expect(sl).toContain("Baseline v2");
    // The Mock provider (development only) must never put its placeholder text into an export.
    expect(pptx.slides.join(" ")).not.toMatch(/mock/i);

    // The decisions slide is the model's facts: the pending request, and the critical risk with no owner.
    const model = await loadExportModel(viewer, projectId);
    expect(model.decisions.length).toBeGreaterThan(0);
    for (const d of model.decisions.slice(0, 7)) expect(pptx.slides[6]).toContain(d.text);
    expect(pptx.slides[6]).toContain("Add a sponsor briefing");
    expect(pptx.slides[6]).not.toContain("Add a gala dinner"); // rejected: not a decision
    expect(pptx.slides[6]).not.toContain("Add a photo booth"); // withdrawn
    // Progress by workstream is a chart with the project's workstreams.
    const streams = await prisma.workstream.findMany({ where: { projectId } });
    for (const w of streams) expect(pptx.charts[0]).toContain(w.name.replace(/&/g, "&amp;"));
    const entry = await prisma.auditLog.findFirstOrThrow({
      where: {
        entityType: "Export",
        entityId: projectId,
        userId: viewer.userId,
        after: { path: ["format"], equals: "pptx" },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(entry.after).toMatchObject({ format: "pptx", baselineVersion: 2 });
    expect(["ai", "template"]).toContain((entry.after as { summarySource: string }).summarySource);
  }, 60_000);

  it("still produces the deck, from the facts alone, when the AI cannot be used (rate limit)", async () => {
    resetRateLimits();
    let last = await createExport(admin, projectId, "pptx");
    for (let i = 0; i < 12; i++) last = await createExport(admin, projectId, "pptx");
    const pptx = await parsePptx(last.body);
    expect(pptx.slides).toHaveLength(8);
    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Export", entityId: projectId, userId: admin.userId },
      orderBy: { createdAt: "desc" },
    });
    expect(entry.after).toMatchObject({ summarySource: "template" });
    expect(pptx.slides[1]).toContain("% complete");
    resetRateLimits();
  }, 120_000);

  it("is refused to people without access", async () => {
    await expect(createExport(stranger, projectId, "pptx")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createExport(B, projectId, "pptx")).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Arabic exports from a real project", () => {
  const ARABIC = /[؀-ۿ]/;

  it("every Arabic file says so in its name, English names are unchanged", async () => {
    expect((await createExport(pm, projectId, "excel", { lang: "ar" })).fileName).toBe(
      `Export-Conference-${tag}_excel-ar_2027-03-07_baseline-v2.xlsx`
    );
    expect((await createExport(pm, projectId, "pdf", { lang: "ar" })).fileName).toBe(
      `Export-Conference-${tag}_plan-ar_2027-03-07_baseline-v2.pdf`
    );
    expect(
      (await createExport(pm, projectId, "csv", { table: "risks", lang: "ar" })).fileName
    ).toBe(`Export-Conference-${tag}_csv-risks-ar_2027-03-07_baseline-v2.csv`);
    expect((await createExport(pm, projectId, "excel", { lang: "en" })).fileName).toBe(
      `Export-Conference-${tag}_excel_2027-03-07_baseline-v2.xlsx`
    );
  });

  it("the Arabic workbook has Arabic sheets with the same rows and dates as the English one", async () => {
    const en = new ExcelJS.Workbook();
    await en.xlsx.load((await createExport(pm, projectId, "excel")).body as never);
    const ar = new ExcelJS.Workbook();
    await ar.xlsx.load((await createExport(pm, projectId, "excel", { lang: "ar" })).body as never);
    expect(ar.worksheets.length).toBe(en.worksheets.length);
    for (const [i, ws] of en.worksheets.entries()) {
      expect(ar.worksheets[i].name).toMatch(ARABIC);
      expect(ar.worksheets[i].rowCount).toBe(ws.rowCount);
    }
    const s = (wb: ExcelJS.Workbook) => wb.worksheets[2]; // 0 = About, 1 = Timeline, 2 = the schedule
    for (let r = 2; r <= Math.min(12, s(en).rowCount); r++)
      for (const c of [1, 8, 9, 10, 11])
        expect(String(s(ar).getRow(r).getCell(c).value), `r${r} c${c}`).toBe(
          String(s(en).getRow(r).getCell(c).value)
        );
  });

  it("is audited with its language, and is refused to the same people as the English file", async () => {
    await createExport(viewer, projectId, "excel", { lang: "ar" });
    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Export", entityId: projectId, userId: viewer.userId },
      orderBy: { createdAt: "desc" },
    });
    expect(entry.after).toMatchObject({ lang: "ar" });
    await expect(createExport(stranger, projectId, "excel", { lang: "ar" })).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(createExport(B, projectId, "pdf", { lang: "ar" })).rejects.toBeInstanceOf(
      ForbiddenError
    );
  });
});
