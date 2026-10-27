"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { changeUserRole, createOrgUser, EmailTakenError } from "@/server/accounts";
import { ForbiddenError } from "@/lib/auth/permissions";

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
