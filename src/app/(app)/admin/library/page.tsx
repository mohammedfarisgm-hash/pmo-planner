import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireActor } from "@/lib/auth/session";
import { forReader } from "@/server/reader-language";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { listLibrary } from "@/server/stakeholder-library";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { Input } from "@/components/ui/input";
import { createEntryAction, deleteEntryAction, updateEntryAction } from "./actions";

export default async function StakeholderLibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "org:manage_library")) notFound();
  const [entries, sp] = await Promise.all([listLibrary(actor), searchParams]);
  const t = await getTranslations("admin.library");
  const ta = await getTranslations("admin");
  const tw = await getTranslations("wizard.common");
  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground max-w-prose text-sm">{t("intro")}</p>
      {sp.saved && (
        <p role="status" className="rounded border border-green-600 p-2 text-sm">
          {ta("saved")}
        </p>
      )}
      {sp.error && (
        <p role="alert" className="border-destructive text-destructive rounded border p-2 text-sm">
          {await forReader(sp.error)}
        </p>
      )}

      <form
        action={createEntryAction}
        className="grid gap-3 rounded-md border p-4 md:grid-cols-[1fr_2fr_auto_auto] md:items-end"
      >
        <label className="grid gap-1 text-sm">
          {t("newRole")}
          <Input name="roleName" required maxLength={160} placeholder={t("newRolePlaceholder")} />
        </label>
        <label className="grid gap-1 text-sm">
          {t("concerns")}
          <Input name="defaultConcerns" maxLength={1000} placeholder={t("concernsPlaceholder")} />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" name="isExternal" /> {t("external")}
        </label>
        <Button type="submit">{t("addRole")}</Button>
      </form>

      <ul className="divide-y rounded-md border" aria-label={t("listLabel")}>
        {entries.length === 0 && (
          <li className="text-muted-foreground p-4 text-sm">{t("empty")}</li>
        )}
        {entries.map((e) => (
          <li key={e.id} data-testid="library-entry" className="p-3">
            <form
              action={updateEntryAction}
              className="grid gap-3 md:grid-cols-[1fr_2fr_auto_auto_auto] md:items-center"
            >
              <input type="hidden" name="entryId" value={e.id} />
              <Input
                name="roleName"
                defaultValue={e.roleName}
                required
                maxLength={160}
                aria-label={t("roleName", { name: e.roleName })}
              />
              <Input
                name="defaultConcerns"
                defaultValue={e.defaultConcerns ?? ""}
                maxLength={1000}
                aria-label={t("concernsOf", { name: e.roleName })}
              />
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="isExternal" defaultChecked={e.isExternal} />{" "}
                {t("external")}
              </label>
              <Button type="submit" size="sm" variant="outline">
                {ta("save")}
              </Button>
              <ConfirmSubmit
                size="sm"
                label={t("delete")}
                ariaLabel={t("deleteLabel", { name: e.roleName })}
                question={t("deleteQuestion", { name: e.roleName })}
                yes={t("deleteYes")}
                cancel={tw("cancel")}
                formAction={deleteEntryAction}
              />
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
