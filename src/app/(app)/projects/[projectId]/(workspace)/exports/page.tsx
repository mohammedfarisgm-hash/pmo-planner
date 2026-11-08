import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { TABLE_IDS, type TableId } from "@/lib/exports/tables";
import { baselineTag, cleanFileNamePart } from "@/lib/exports/sanitize";
import { todayDay } from "@/lib/clock";
import { loadExportsHeader } from "@/server/exports";

const TABLE_LABEL: Record<TableId, string> = {
  timeline: "Timeline and event dates",
  schedule: "WBS and schedule",
  stakeholders: "Stakeholders",
  raci: "RACI",
  risks: "Risks",
  comms: "Communication plan",
  milestones: "Milestones",
  changes: "Change log (all requests)",
};

const FORMATS = [
  {
    key: "excel",
    label: "Excel workbook",
    ext: ".xlsx",
    text: "WBS and schedule, stakeholders, RACI, risks, communication plan, milestones and the Change Log of every change request with its status. The audit copy.",
  },
  {
    key: "pdf",
    label: "Project plan (PDF)",
    ext: ".pdf",
    text: "Cover, charter summary, scope, WBS, schedule with a Gantt snapshot, stakeholders, RACI, risks, communication plan and a change log of approved requests.",
  },
  {
    key: "pptx",
    label: "Status deck (PowerPoint)",
    ext: ".pptx",
    text: "Eight slides: summary, RAG overview, milestones, progress by workstream, top risks, decisions needed and next steps.",
  },
  {
    key: "msproject",
    label: "MS Project XML",
    ext: ".xml",
    text: "Tasks with the working calendar and holidays, dependencies with type and lag, start-no-earlier-than constraints and baseline dates.",
  },
] as const;

export default async function ExportsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const [{ projectId }, actor] = await Promise.all([params, requireActor()]);
  const guard = (e: unknown): never => {
    if (e instanceof ForbiddenError) notFound();
    throw e;
  };
  const head = await loadExportsHeader(actor, projectId).catch(guard);
  const base = `/api/projects/${head.projectId}/export`;
  const example = `${cleanFileNamePart(head.projectName) || "project"}_excel_${todayDay()}_${baselineTag(head.baselineVersion)}.xlsx`;
  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold">Exports</h2>
        <p className="text-muted-foreground max-w-3xl text-sm">
          Every file is built from the project as it is now and shows the baseline version and the
          date it was made. Files are named like <code className="text-xs">{example}</code>. Each
          download is recorded in the audit log.
        </p>
      </header>

      <ul className="grid gap-3 sm:grid-cols-2" data-testid="export-list">
        {FORMATS.map((f) => (
          <li key={f.key} className="space-y-2 rounded-md border p-4">
            <h3 className="font-medium">{f.label}</h3>
            <p className="text-muted-foreground text-sm">{f.text}</p>
            <a
              href={`${base}/${f.key}`}
              download
              data-testid={`export-${f.key}`}
              className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm"
            >
              <Download className="size-4" aria-hidden /> Download {f.ext}
            </a>
            {f.key !== "msproject" && (
              <a
                href={`${base}/${f.key}?lang=ar`}
                download
                data-testid={`export-${f.key}-ar`}
                lang="ar"
                className="ms-2 inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm"
              >
                <Download className="size-4" aria-hidden /> العربية {f.ext}
              </a>
            )}
          </li>
        ))}
      </ul>

      <section aria-labelledby="csv-h" className="space-y-2">
        <h3 id="csv-h" className="font-medium">
          CSV
        </h3>
        <p className="text-muted-foreground text-sm">
          One table per file (UTF-8, comma separated). Text that could be read as a spreadsheet
          formula is stored with a leading quote.
        </p>
        <ul className="flex flex-wrap gap-2">
          {TABLE_IDS.map((t) => (
            <li key={t}>
              <a
                href={`${base}/csv?table=${t}`}
                download
                data-testid={`export-csv-${t}`}
                className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm"
              >
                <Download className="size-4" aria-hidden /> {TABLE_LABEL[t]}
              </a>
              <a
                href={`${base}/csv?table=${t}&lang=ar`}
                download
                data-testid={`export-csv-${t}-ar`}
                lang="ar"
                aria-label={`${TABLE_LABEL[t]} (Arabic)`}
                className="ms-1 inline-flex items-center rounded-md border px-2 py-1.5 text-sm"
              >
                ع
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
