import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { enumLabel } from "@/i18n/enum-label";
import { requireActor } from "@/lib/auth/session";
import { forReader } from "@/server/reader-language";
import { ForbiddenError } from "@/lib/auth/permissions";
import { listTeam, MEMBER_ROLES } from "@/server/team";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { addMemberAction, changeMemberRoleAction, removeMemberAction } from "./actions";

export default async function TeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const [{ projectId }, sp, actor] = await Promise.all([params, searchParams, requireActor()]);
  const team = await listTeam(actor, projectId).catch((e) => {
    if (e instanceof ForbiddenError) notFound(); // foreign and missing projects look the same
    throw e;
  });
  const t = await getTranslations("team");
  const te = await getTranslations("enums");
  // The workspace layout above this page already has the way back to the projects and the page's one main heading (the
  // project's name): a tab's own title is a second-level heading, like every other tab's.
  return (
    <section className="max-w-2xl space-y-6">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      {sp.saved && (
        <p role="status" className="rounded border border-green-600 p-2 text-sm">
          {t("saved")}
        </p>
      )}
      {sp.error && (
        <p role="alert" className="border-destructive text-destructive rounded border p-2 text-sm">
          {await forReader(sp.error)}
        </p>
      )}
      <table className="w-full text-sm">
        <caption className="sr-only">{t("caption")}</caption>
        <thead>
          <tr className="text-start">
            <th className="py-2">{t("name")}</th>
            <th>{t("email")}</th>
            <th>{t("role")}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t" data-testid="team-row">
            <td className="py-2">{team.owner.name}</td>
            <td>{team.owner.email}</td>
            <td>
              <Badge>{enumLabel(te, "projectRole", "OWNER")}</Badge>
            </td>
          </tr>
          {team.members.map((m) => (
            <tr key={m.id} className="border-t" data-testid="team-row">
              <td className="py-2">{m.user.name}</td>
              <td>{m.user.email}</td>
              <td>
                {team.canManage ? (
                  <div className="flex items-center gap-2">
                    <form action={changeMemberRoleAction} className="flex items-center gap-2">
                      <input type="hidden" name="projectId" value={projectId} />
                      <input type="hidden" name="memberId" value={m.id} />
                      <select
                        name="role"
                        defaultValue={m.role}
                        className="rounded border px-2 py-1"
                        aria-label={t("roleOf", { name: m.user.name })}
                      >
                        {MEMBER_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {enumLabel(te, "projectRole", r)}
                          </option>
                        ))}
                      </select>
                      <Button type="submit" size="sm" variant="outline">
                        {t("save")}
                      </Button>
                    </form>
                    <form action={removeMemberAction}>
                      <input type="hidden" name="projectId" value={projectId} />
                      <input type="hidden" name="memberId" value={m.id} />
                      <Button
                        type="submit"
                        size="sm"
                        variant="ghost"
                        aria-label={t("removeLabel", { name: m.user.name })}
                      >
                        {t("remove")}
                      </Button>
                    </form>
                  </div>
                ) : (
                  <Badge variant="secondary">{enumLabel(te, "projectRole", m.role)}</Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {team.canManage && (
        <form action={addMemberAction} className="flex flex-wrap items-center gap-2 border-t pt-4">
          <input type="hidden" name="projectId" value={projectId} />
          <select
            name="userId"
            className="rounded border px-2 py-1.5"
            aria-label={t("person")}
            required
          >
            <option value="">{t("addPerson")}</option>
            {team.candidates.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.email})
              </option>
            ))}
          </select>
          <select
            name="role"
            defaultValue="CONTRIBUTOR"
            className="rounded border px-2 py-1.5"
            aria-label={t("role")}
          >
            {MEMBER_ROLES.map((r) => (
              <option key={r} value={r}>
                {enumLabel(te, "projectRole", r)}
              </option>
            ))}
          </select>
          <Button type="submit">{t("add")}</Button>
        </form>
      )}
    </section>
  );
}
