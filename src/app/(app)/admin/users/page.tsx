import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { enumLabel } from "@/i18n/enum-label";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";

import { listOrgUsers } from "@/server/accounts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { lockedUntil } from "@/server/login-throttle";
import { forReader } from "@/server/reader-language";
import { changeRoleAction, createUserAction, unlockUserAction } from "./actions";

const ROLES = ["ORG_ADMIN", "PROJECT_MANAGER", "TEAM_MEMBER", "VIEWER"] as const;

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const [sp, actor] = await Promise.all([searchParams, requireActor()]);
  if (!hasOrgPermission(actor.role, "org:manage_users")) notFound();
  const members = await listOrgUsers(actor);
  const locked = await lockedUntil(members.map((m) => m.user.email));
  const t = await getTranslations("admin.users");
  const ta = await getTranslations("admin");
  const te = await getTranslations("enums");
  return (
    <section className="space-y-8">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      {/* What the last action did, or why it was refused (a taken e-mail and a short password used to say nothing). */}
      {sp.saved && (
        <p
          role="status"
          className="rounded border border-green-600 p-2 text-sm"
          data-testid="users-saved"
        >
          {await forReader(sp.saved)}
        </p>
      )}
      {sp.error && (
        <p
          role="alert"
          className="border-destructive text-destructive rounded border p-2 text-sm"
          data-testid="users-error"
        >
          {await forReader(sp.error)}
        </p>
      )}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-start">
            <th className="py-2">{t("name")}</th>
            <th>{t("email")}</th>
            <th>{t("role")}</th>
            <th>{t("signIn")}</th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.id} className="border-t">
              <td className="py-2">{m.user.name}</td>
              <td>{m.user.email}</td>
              <td>
                <form action={changeRoleAction} className="flex items-center gap-2">
                  <input type="hidden" name="userId" value={m.user.id} />
                  <select
                    name="role"
                    defaultValue={m.role}
                    aria-label={t("roleOf", { name: m.user.name })}
                    className="rounded border px-2 py-1"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {enumLabel(te, "orgRole", r)}
                      </option>
                    ))}
                  </select>
                  <Button type="submit" size="sm" variant="outline">
                    {ta("save")}
                  </Button>
                </form>
              </td>
              <td>
                {locked.has(m.user.email.toLowerCase()) ? (
                  <form action={unlockUserAction} className="flex items-center gap-2">
                    <input type="hidden" name="userId" value={m.user.id} />
                    <span className="text-destructive text-xs" data-testid="locked-badge">
                      {t("locked")}
                    </span>
                    <Button type="submit" size="sm" variant="outline">
                      {t("unlock")}
                    </Button>
                  </form>
                ) : (
                  <span className="text-muted-foreground text-xs">{t("ok")}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form action={createUserAction} className="grid max-w-md gap-3">
        <h2 className="font-medium">{t("add")}</h2>
        <Input name="name" placeholder={t("name")} required />
        <Input name="email" type="email" placeholder={t("email")} required />
        <Input
          name="password"
          type="password"
          placeholder={t("passwordPlaceholder")}
          minLength={8}
          required
        />
        <select
          name="role"
          aria-label={t("roleOfNew")}
          className="rounded border px-2 py-2"
          defaultValue="TEAM_MEMBER"
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {enumLabel(te, "orgRole", r)}
            </option>
          ))}
        </select>
        <Button type="submit">{t("create")}</Button>
      </form>
    </section>
  );
}
