"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireActor } from "@/lib/auth/session";
import { changeUserRole, createOrgUser, EmailTakenError } from "@/server/accounts";
import { ForbiddenError } from "@/lib/auth/permissions";
import { unlockAccount } from "@/server/login-throttle";

/** Back to the Users page with what happened: the page shows it in the reader's language. */
function back(kind: "saved" | "error", msg: string): never {
  redirect(`/admin/users?${kind}=${encodeURIComponent(msg)}`);
}

/**
 * Why the service refused, as a sentence for the person who pressed the button; null for anything else (a real fault,
 * which is thrown on). A refused field answers with the first issue's own sentence, never with the list of issues. These
 * three used to be swallowed (the form just emptied) or thrown (the page failed with a server error).
 */
function refusal(e: unknown): string | null {
  if (e instanceof ZodError) return e.issues[0]?.message ?? "Invalid input";
  if (e instanceof EmailTakenError || e instanceof ForbiddenError) return e.message;
  return null;
}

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
    const said = refusal(e);
    if (said) back("error", said);
    throw e;
  }
  revalidatePath("/admin/users");
  back("saved", "User added.");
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
    const said = refusal(e);
    if (said) back("error", said);
    throw e;
  }
  revalidatePath("/admin/users");
  back("saved", "Role changed.");
}
