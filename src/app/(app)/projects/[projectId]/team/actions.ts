"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import {
  addMember,
  changeMemberRole,
  removeMember,
  TeamError,
  type MemberRole,
} from "@/server/team";

const page = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/team`;

async function run(projectId: string, fn: () => Promise<unknown>): Promise<never> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof TeamError)
      redirect(`${page(projectId)}?error=${encodeURIComponent(e.message)}`);
    if (e instanceof ForbiddenError) redirect(`${page(projectId)}?error=Not+allowed`);
    throw e;
  }
  revalidatePath(page(projectId));
  redirect(`${page(projectId)}?saved=1`);
}

export async function addMemberAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const projectId = String(fd.get("projectId"));
  await run(projectId, () =>
    addMember(actor, projectId, String(fd.get("userId")), String(fd.get("role")) as MemberRole)
  );
}

export async function changeMemberRoleAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const projectId = String(fd.get("projectId"));
  await run(projectId, () =>
    changeMemberRole(
      actor,
      projectId,
      String(fd.get("memberId")),
      String(fd.get("role")) as MemberRole
    )
  );
}

export async function removeMemberAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const projectId = String(fd.get("projectId"));
  await run(projectId, () => removeMember(actor, projectId, String(fd.get("memberId"))));
}
