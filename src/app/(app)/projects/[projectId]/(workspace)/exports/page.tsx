import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LOCALE_NAMES } from "@/i18n/config";
import { Download } from "lucide-react";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { TABLE_IDS } from "@/lib/exports/tables";
import { baselineTag, cleanFileNamePart } from "@/lib/exports/sanitize";
import { todayDay } from "@/lib/clock";
import { loadExportsHeader } from "@/server/exports";

/** The files, in order; their names and descriptions are `exportsPage.formats` and `exportsPage.about`. */
const FORMATS = [
  { key: "excel", ext: ".xlsx" },
  { key: "pdf", ext: ".pdf" },
  { key: "pptx", ext: ".pptx" },
  { key: "msproject", ext: ".xml" },
] as const;

export default async function ExportsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const [{ projectId }, actor] = await Promise.all([params, requireActor()]);
  const guard = (e: unknown): never => {
    if (e instanceof ForbiddenError) notFound();
    throw e;
  };
  const head = await loadExportsHeader(actor, projectId).catch(guard);
  const base = `/api/projects/${head.projectId}/export`;
  const t = await getTranslations("exportsPage");
  const example = `${cleanFileNamePart(head.projectName) || "project"}_excel_${todayDay()}_${baselineTag(head.baselineVersion)}.xlsx`;
  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="text-muted-foreground max-w-3xl text-sm">
          {t.rich("intro", {
            example,
            code: (chunks) => <code className="text-xs">{chunks}</code>,
          })}
        </p>
      </header>

      <ul className="grid gap-3 sm:grid-cols-2" data-testid="export-list">
        {FORMATS.map((f) => (
          <li key={f.key} className="space-y-2 rounded-md border p-4">
            <h3 className="font-medium">{t(`formats.${f.key}`)}</h3>
            <p className="text-muted-foreground text-sm">{t(`about.${f.key}`)}</p>
            <a
              href={`${base}/${f.key}`}
              download
              data-testid={`export-${f.key}`}
              className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm"
            >
              <Download className="size-4" aria-hidden /> {t("download", { ext: f.ext })}
            </a>
            {f.key !== "msproject" && (
              <a
                href={`${base}/${f.key}?lang=ar`}
                download
                data-testid={`export-${f.key}-ar`}
                lang="ar"
                className="ms-2 inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm"
              >
                <Download className="size-4" aria-hidden /> {LOCALE_NAMES.ar} {f.ext}
              </a>
            )}
          </li>
        ))}
      </ul>

      <section aria-labelledby="csv-h" className="space-y-2">
        <h3 id="csv-h" className="font-medium">
          {t("csvTitle")}
        </h3>
        <p className="text-muted-foreground text-sm">{t("csvIntro")}</p>
        <ul className="flex flex-wrap gap-2">
          {TABLE_IDS.map((table) => (
            <li key={table}>
              <a
                href={`${base}/csv?table=${table}`}
                download
                data-testid={`export-csv-${table}`}
                className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm"
              >
                <Download className="size-4" aria-hidden /> {t(`tables.${table}`)}
              </a>
              <a
                href={`${base}/csv?table=${table}&lang=ar`}
                download
                data-testid={`export-csv-${table}-ar`}
                lang="ar"
                aria-label={t("arabicCsv", { table: t(`tables.${table}`) })}
                className="ms-1 inline-flex items-center rounded-md border px-2 py-1.5 text-sm"
              >
                {LOCALE_NAMES.ar.slice(1, 2)}
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
