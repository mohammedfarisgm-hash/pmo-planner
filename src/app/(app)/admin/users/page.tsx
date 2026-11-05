import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { hasOrgPermission } from "@/lib/auth/permissions";
import { ORG_ROLE_LABELS, labelOf } from "@/lib/labels";
import { listOrgUsers } from "@/server/accounts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { lockedUntil } from "@/server/login-throttle";
import { changeRoleAction, createUserAction, unlockUserAction } from "./actions";

const ROLES = ["ORG_ADMIN", "PROJECT_MANAGER", "TEAM_MEMBER", "VIEWER"] as const;

export default async function AdminUsersPage() {
  const actor = await requireActor();
  if (!hasOrgPermission(actor.role, "org:manage_users")) notFound();
  const members = await listOrgUsers(actor);
  const locked = await lockedUntil(members.map((m) => m.user.email));
  return (
    <section className="space-y-8">
      <h1 className="text-2xl font-semibold">Users</h1>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="py-2">Name</th>
            <th>Email</th>
            <th>Role</th>
            <th>Sign-in</th>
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
                    aria-label={`Role of ${m.user.name}`}
                    className="rounded border px-2 py-1"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {labelOf(ORG_ROLE_LABELS, r)}
                      </option>
                    ))}
                  </select>
                  <Button type="submit" size="sm" variant="outline">
                    Save
                  </Button>
                </form>
              </td>
              <td>
                {locked.has(m.user.email.toLowerCase()) ? (
                  <form action={unlockUserAction} className="flex items-center gap-2">
                    <input type="hidden" name="userId" value={m.user.id} />
                    <span className="text-destructive text-xs" data-testid="locked-badge">
                      Locked after too many failed attempts
                    </span>
                    <Button type="submit" size="sm" variant="outline">
                      Unlock
                    </Button>
                  </form>
                ) : (
                  <span className="text-muted-foreground text-xs">OK</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form action={createUserAction} className="grid max-w-md gap-3">
        <h2 className="font-medium">Add user</h2>
        <Input name="name" placeholder="Name" required />
        <Input name="email" type="email" placeholder="Email" required />
        <Input name="password" type="password" placeholder="Temporary password (min 8)" required />
        <select
          name="role"
          aria-label="Role of the new user"
          className="rounded border px-2 py-2"
          defaultValue="TEAM_MEMBER"
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {labelOf(ORG_ROLE_LABELS, r)}
            </option>
          ))}
        </select>
        <Button type="submit">Create user</Button>
      </form>
    </section>
  );
}
