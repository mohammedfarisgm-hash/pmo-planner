import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveAsTemplateAction } from "@/app/(app)/templates/actions";

/**
 * "Save as template" on a project: a private template with the plan's structure (never dates, names, progress or
 * baselines; see the template library). Collapsed until asked for.
 */
export function SaveAsTemplate({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const t = useTranslations("templates");
  return (
    <details className="relative text-sm" data-testid="save-as-template">
      <summary className="cursor-pointer underline">{t("saveAs")}</summary>
      <form
        action={saveAsTemplateAction}
        className="bg-background absolute end-0 z-10 mt-1 grid w-80 gap-2 rounded-md border p-3 shadow"
      >
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="back" value={`/projects/${projectId}`} />
        <p
          role="note"
          className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          data-testid="save-template-warning"
        >
          {t("saveWarning")}
        </p>
        <p className="text-muted-foreground text-xs">{t("keeps")}</p>
        <label className="grid gap-1">
          {t("nameLabel")}
          <Input
            name="name"
            required
            maxLength={200}
            defaultValue={t("defaultName", { project: projectName })}
          />
        </label>
        <label className="grid gap-1">
          {t("descriptionOptional")}
          <Input name="description" maxLength={2000} />
        </label>
        <Button type="submit" size="sm">
          {t("saveTemplate")}
        </Button>
      </form>
    </details>
  );
}
