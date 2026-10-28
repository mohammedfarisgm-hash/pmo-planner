import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { listLibrary } from "@/server/stakeholder-library";
import { Button } from "@/components/ui/button";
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
  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">Stakeholder library</h1>
      <p className="text-muted-foreground max-w-prose text-sm">
        The roles your organization works with most. When a project manager asks for stakeholder
        suggestions, these are offered first, with the concerns you list here as the starting point.
        Power, interest and attitude are assessed per project.
      </p>
      {sp.saved && (
        <p role="status" className="rounded border border-green-600 p-2 text-sm">
          Saved.
        </p>
      )}
      {sp.error && (
        <p role="alert" className="border-destructive text-destructive rounded border p-2 text-sm">
          {sp.error}
        </p>
      )}

      <form
        action={createEntryAction}
        className="grid gap-3 rounded-md border p-4 md:grid-cols-[1fr_2fr_auto_auto] md:items-end"
      >
        <label className="grid gap-1 text-sm">
          New role
          <Input name="roleName" required maxLength={160} placeholder="e.g. Works Council" />
        </label>
        <label className="grid gap-1 text-sm">
          Usual concerns
          <Input
            name="defaultConcerns"
            maxLength={1000}
            placeholder="What they typically care about"
          />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" name="isExternal" /> External
        </label>
        <Button type="submit">Add role</Button>
      </form>

      <ul className="divide-y rounded-md border" aria-label="Library roles">
        {entries.length === 0 && (
          <li className="text-muted-foreground p-4 text-sm">
            The library is empty. Suggestions will use common private-sector roles instead.
          </li>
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
                aria-label={`Role name: ${e.roleName}`}
              />
              <Input
                name="defaultConcerns"
                defaultValue={e.defaultConcerns ?? ""}
                maxLength={1000}
                aria-label={`Usual concerns of ${e.roleName}`}
              />
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="isExternal" defaultChecked={e.isExternal} /> External
              </label>
              <Button type="submit" size="sm" variant="outline">
                Save
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="ghost"
                formAction={deleteEntryAction}
                aria-label={`Delete ${e.roleName}`}
              >
                Delete
              </Button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
