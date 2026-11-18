import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TemplateSummary } from "@/lib/templates/view";
import {
  archiveTemplateAction,
  duplicateTemplateAction,
  publishTemplateAction,
  renameTemplateAction,
} from "@/app/(app)/templates/actions";

/**
 * The buttons of one template. What is shown follows what the server will allow (`canManage`, `canPublish`); the server
 * enforces it again on every action, so this only keeps the page honest.
 */
export function TemplateActions({ t, back }: { t: TemplateSummary; back: string }) {
  const words = useTranslations("templates");
  const hidden = (
    <>
      <input type="hidden" name="ref" value={t.ref} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="template-actions">
      <Link href={`/templates/${encodeURIComponent(t.ref)}`} className="underline">
        {words("preview")}
      </Link>
      {!t.archived && !t.invalid && (
        <Link href={`/projects/new?template=${encodeURIComponent(t.ref)}`} className="underline">
          {words("start")}
        </Link>
      )}
      <a href={`/api/templates/${encodeURIComponent(t.ref)}/export`} className="underline" download>
        {words("exportJson")}
      </a>
      {!t.invalid && (
        <form action={duplicateTemplateAction}>
          {hidden}
          <Button type="submit" size="sm" variant="outline">
            {words("duplicate")}
          </Button>
        </form>
      )}
      {t.canManage && (
        <details className="relative">
          <summary className="cursor-pointer underline">{words("rename")}</summary>
          <form
            action={renameTemplateAction}
            className="bg-background absolute z-10 mt-1 grid w-72 gap-2 rounded-md border p-3 shadow"
          >
            {hidden}
            <label className="grid gap-1 text-sm">
              {words("name")}
              <Input name="name" defaultValue={t.name} required maxLength={200} />
            </label>
            <label className="grid gap-1 text-sm">
              {words("description")}
              <Input name="description" defaultValue={t.description} maxLength={2000} />
            </label>
            <Button type="submit" size="sm">
              {words("save")}
            </Button>
          </form>
        </details>
      )}
      {t.canManage && (
        <form action={archiveTemplateAction}>
          {hidden}
          <input type="hidden" name="archive" value={t.archived ? "0" : "1"} />
          <Button type="submit" size="sm" variant="outline">
            {t.archived ? words("restore") : words("archive")}
          </Button>
        </form>
      )}
      {t.canPublish && !t.archived && t.kind !== "BUILT_IN" && (
        <form action={publishTemplateAction}>
          {hidden}
          <input type="hidden" name="publish" value={t.kind === "ORG_SHARED" ? "0" : "1"} />
          <Button type="submit" size="sm" variant="outline">
            {t.kind === "ORG_SHARED" ? words("makePrivate") : words("share")}
          </Button>
        </form>
      )}
    </div>
  );
}
