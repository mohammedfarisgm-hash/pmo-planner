"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { changeUserRole, createOrgUser, EmailTakenError } from "@/server/accounts";
import { ForbiddenError } from "@/lib/auth/permissions";
import { unlockAccount } from "@/server/login-throttle";

/** An Org Admin lets a locked-out user of their organization try to sign in again now. */
export async function unlockUserAction(formData: FormData): Promise<void> {
  const actor = await requireActor();
  try {
    await unlockAccount(actor, String(formData.get("userId")));
  } catch (e) {
    if (e instanceof ForbiddenError) return;
    throw e;
  }
  revalidatePath("/admin/users");
}

export async function createUserAction(formData: FormData): Promise<void> {
  const actor = await requireActor();
  try {
    await createOrgUser(actor, {
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
      role: String(formData.get("role") ?? "TEAM_MEMBER") as "TEAM_MEMBER",
    });
  } catch (e) {
    if (e instanceof EmailTakenError || e instanceof ForbiddenError) return;
    throw e;
  }
  revalidatePath("/admin/users");
}

export async function changeRoleAction(formData: FormData): Promise<void> {
  const actor = await requireActor();
  try {
    await changeUserRole(
      actor,
      String(formData.get("userId")),
      String(formData.get("role")) as "TEAM_MEMBER"
    );
  } catch (e) {
    if (e instanceof ForbiddenError) return;
    throw e;
  }
  revalidatePath("/admin/users");
}
