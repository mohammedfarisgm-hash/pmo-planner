import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { listTeam, MEMBER_ROLES } from "@/server/team";
import { PROJECT_ROLE_LABELS, labelOf } from "@/lib/labels";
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
  return (
    <section className="max-w-2xl space-y-6">
      <Link href="/dashboard" className="text-muted-foreground text-sm underline">
        All projects
      </Link>
      <h1 className="text-2xl font-semibold">Team</h1>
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
      <table className="w-full text-sm">
        <caption className="sr-only">Project team</caption>
        <thead>
          <tr className="text-left">
            <th className="py-2">Name</th>
            <th>Email</th>
            <th>Role</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t" data-testid="team-row">
            <td className="py-2">{team.owner.name}</td>
            <td>{team.owner.email}</td>
            <td>
              <Badge>Owner</Badge>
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
                        aria-label={`Role of ${m.user.name}`}
                      >
                        {MEMBER_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {labelOf(PROJECT_ROLE_LABELS, r)}
                          </option>
                        ))}
                      </select>
                      <Button type="submit" size="sm" variant="outline">
                        Save
                      </Button>
                    </form>
                    <form action={removeMemberAction}>
                      <input type="hidden" name="projectId" value={projectId} />
                      <input type="hidden" name="memberId" value={m.id} />
                      <Button
                        type="submit"
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${m.user.name}`}
                      >
                        Remove
                      </Button>
                    </form>
                  </div>
                ) : (
                  <Badge variant="secondary">{labelOf(PROJECT_ROLE_LABELS, m.role)}</Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {team.canManage && (
        <form action={addMemberAction} className="flex flex-wrap items-center gap-2 border-t pt-4">
          <input type="hidden" name="projectId" value={projectId} />
          <select name="userId" className="rounded border px-2 py-1.5" aria-label="Person" required>
            <option value="">Add a person...</option>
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
            aria-label="Role"
          >
            {MEMBER_ROLES.map((r) => (
              <option key={r} value={r}>
                {labelOf(PROJECT_ROLE_LABELS, r)}
              </option>
            ))}
          </select>
          <Button type="submit">Add to team</Button>
        </form>
      )}
    </section>
  );
}
