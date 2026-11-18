import "server-only";
import { prisma } from "@/lib/db/prisma";
import { writeAudit } from "@/lib/audit/audit";
import { assertProjectPermission } from "@/lib/auth/permissions";
import { todayDay } from "@/lib/clock";
import type { Actor } from "@/server/accounts";
import { loadProjectAccess } from "@/server/projects";
import { loadPlan } from "@/server/wizard";
import { loadStakeholders } from "@/server/stakeholders";
import { loadComms, loadRaci, loadRisks } from "@/server/governance";
import { loadTracking, toDay } from "@/server/tracking";
import { loadBaselineReadiness } from "@/server/baseline";
import { loadChangeControl } from "@/server/change-control";
import { assembleExportModel, type ExportModel } from "@/lib/exports/model";
import { exportFileName } from "@/lib/exports/sanitize";
import { TABLE_IDS, buildTable, type TableId } from "@/lib/exports/tables";
import { tableToCsv } from "@/lib/exports/csv/csv";
import { buildWorkbook } from "@/lib/exports/excel/excel";
import { labeller, type ExportLang } from "@/lib/exports/lang";
import { buildStatusDeck } from "@/lib/exports/pptx/status-deck";
import { applyDecisionPhrasing, statusFacts, templateStatusText } from "@/lib/exports/status-facts";
import { statusSummary, type StatusSummaryResult } from "@/lib/ai/capabilities/status-summary";
import { AIConfigError } from "@/lib/ai/errors";
import { buildPlanPdf } from "@/lib/exports/pdf/plan-document";
import { buildMsProjectXml } from "@/lib/exports/msproject-xml/msproject";

/**
 * Exports. One loader assembles the plain `ExportModel` through the SAME service functions the screens use,
 * so what a person may export is exactly what they may see: tenant scoping and project access are decided by
 * those functions, and exporting additionally needs `project:export` on the project. A foreign project is the
 * same "not found" as a missing one. The writers (`src/lib/exports/`) are pure and know nothing of the
 * database. Every export is written to the audit log.
 */

export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportError";
  }
}

export const EXPORT_FORMATS = ["excel", "csv", "msproject", "pdf", "pptx"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const isExportFormat = (v: string): v is ExportFormat =>
  (EXPORT_FORMATS as readonly string[]).includes(v);

/** What the Exports tab shows: the project's name and its latest baseline version. Needs `project:export`. */
export async function loadExportsHeader(actor: Actor, projectId: string) {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:export");
  const last = await prisma.baseline.findFirst({
    where: { projectId: project.id },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  return {
    projectId: project.id,
    projectName: project.name,
    baselineVersion: last?.version ?? null,
  };
}

export async function loadExportModel(
  actor: Actor,
  projectId: string,
  lang: ExportLang = "en"
): Promise<ExportModel> {
  const { project, ctx } = await loadProjectAccess(actor, projectId);
  assertProjectPermission(ctx, "project:export");
  const [tracking, plan, stakeholders, raci, risks, comms, control, readiness, org] =
    await Promise.all([
      loadTracking(actor, project.id),
      loadPlan(actor, project.id),
      loadStakeholders(actor, project.id),
      loadRaci(actor, project.id),
      loadRisks(actor, project.id),
      loadComms(actor, project.id),
      loadChangeControl(actor, project.id),
      loadBaselineReadiness(actor, project.id).catch(() => null),
      prisma.organization.findUniqueOrThrow({
        where: { id: actor.organizationId },
        select: { name: true, logoUrl: true },
      }),
    ]);
  // The names of the non-working days (the tracking view only needs their dates).
  const calendars = await prisma.calendar.findMany({
    where: { organizationId: actor.organizationId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const calendarId = (calendars.find((c) => c.id === project.calendarId) ?? calendars[0])?.id;
  const holidayRows = calendarId
    ? await prisma.holiday.findMany({
        where: { calendarId, OR: [{ projectId: null }, { projectId: project.id }] },
        select: { date: true, name: true },
      })
    : [];
  const holidayNames = Object.fromEntries(holidayRows.map((h) => [toDay(h.date), h.name]));
  const owner = await prisma.user.findUniqueOrThrow({
    where: { id: project.ownerId },
    select: { name: true },
  });
  return assembleExportModel({
    project: {
      id: project.id,
      name: project.name,
      description: project.description,
      type: project.type,
      currency: project.currency,
      budgetAmount: project.budgetAmount === null ? null : Number(project.budgetAmount),
      scale: project.scale,
      pmPosition: project.pmPosition,
      ownerName: owner.name,
      constraints: project.constraints ?? "",
      deliverables: project.deliverables ?? "",
      startDate: project.startDate ? toDay(project.startDate) : null,
      eventFlexible: project.eventFlexible,
      noFixedDate: project.noFixedDate,
    },
    organization: org,
    exportDate: todayDay(),
    holidayNames,
    lang,
    tracking,
    plan,
    stakeholders: stakeholders.rows,
    raci,
    risks,
    comms,
    changes: control.requests,
    readiness,
  });
}

/**
 * The status deck's wording. The AI phrases the facts through `statusSummary` (which already falls back to the
 * no-AI text when no provider is configured or every one fails). Whatever else goes wrong with it (a rate limit,
 * an unexpected error) must never stop a person getting their report: the no-AI text is used and the audit entry
 * says so.
 *
 * An ARABIC deck is never worded by the AI: the model phrases in English, and a deck that mixes the two languages in its
 * sentences is worse than one built from the facts. It uses the no-AI text, written in Arabic from the same facts.
 */
async function deckSummary(
  actor: Actor,
  projectId: string,
  model: ExportModel,
  lang: ExportLang
): Promise<StatusSummaryResult> {
  const facts = statusFacts(model);
  if (lang !== "en")
    return {
      text: templateStatusText(facts, labeller(lang)),
      decisions: applyDecisionPhrasing(facts, []),
      source: "template",
    };
  try {
    return await statusSummary(facts, {
      organizationId: actor.organizationId,
      userId: actor.userId,
      projectId,
    });
  } catch (e) {
    // A misconfigured AI setting (a test-only switch outside test mode) is not a failure to work around: say so.
    if (e instanceof AIConfigError) throw e;
    console.error(
      "status summary failed, using the no-AI text:",
      e instanceof Error ? e.message : e
    );
    return {
      text: templateStatusText(facts),
      decisions: applyDecisionPhrasing(facts, []),
      source: "template",
    };
  }
}

export interface ExportFile {
  fileName: string;
  contentType: string;
  body: Buffer;
}

export interface ExportOptions {
  /** For CSV: which table (default: the schedule). */
  table?: string;
  /** The language of the fixed words and the layout: English (the default) or Arabic (right to left). MS Project XML has none. */
  lang?: ExportLang;
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Builds one export file for the actor, writes the audit entry, and returns the file. */
export async function createExport(
  actor: Actor,
  projectId: string,
  format: ExportFormat,
  opts: ExportOptions = {}
): Promise<ExportFile> {
  const lang: ExportLang = opts.lang ?? "en";
  const model = await loadExportModel(actor, projectId, lang);
  // An Arabic file says so in its name, so it never replaces an English one of the same day.
  const suffix = lang === "ar" ? "-ar" : "";
  const base = {
    projectName: model.meta.projectName,
    date: model.meta.exportDate,
    baselineVersion: model.meta.baselineVersion,
  };
  let file: ExportFile;
  let detail: Record<string, unknown> = {};
  switch (format) {
    case "excel":
      file = {
        fileName: exportFileName({ ...base, kind: `excel${suffix}`, ext: "xlsx" }),
        contentType: XLSX_TYPE,
        body: await buildWorkbook(model, lang),
      };
      break;
    case "pdf":
      file = {
        fileName: exportFileName({ ...base, kind: `plan${suffix}`, ext: "pdf" }),
        contentType: "application/pdf",
        body: await buildPlanPdf(model, lang),
      };
      break;
    case "pptx": {
      const summary = await deckSummary(actor, projectId, model, lang);
      file = {
        fileName: exportFileName({ ...base, kind: `status-deck${suffix}`, ext: "pptx" }),
        contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        body: await buildStatusDeck({
          model,
          text: summary.text,
          decisions: summary.decisions,
          source: summary.source,
          lang,
        }),
      };
      detail = {
        summarySource: summary.source,
        decisionsPhrasedByAi: summary.decisions.filter((d) => d.phrased).length,
        decisions: summary.decisions.length,
      };
      break;
    }
    case "msproject":
      file = {
        fileName: exportFileName({ ...base, kind: "msproject", ext: "xml" }),
        contentType: "application/xml; charset=utf-8",
        body: Buffer.from(buildMsProjectXml(model), "utf8"),
      };
      break;
    case "csv": {
      const id = (opts.table ?? "schedule") as TableId;
      if (!(TABLE_IDS as readonly string[]).includes(id))
        throw new ExportError(`Unknown table. Choose one of: ${TABLE_IDS.join(", ")}.`);
      file = {
        fileName: exportFileName({ ...base, kind: `csv-${id}${suffix}`, ext: "csv" }),
        contentType: "text/csv; charset=utf-8",
        body: Buffer.from(tableToCsv(buildTable(model, id, lang), lang), "utf8"),
      };
      detail = { table: id };
      break;
    }
  }
  await writeAudit({
    organizationId: actor.organizationId,
    userId: actor.userId,
    entityType: "Export",
    entityId: projectId,
    action: "CREATE",
    after: {
      format,
      fileName: file.fileName,
      bytes: file.body.length,
      baselineVersion: model.meta.baselineVersion,
      lang,
      ...detail,
    },
  });
  return file;
}
