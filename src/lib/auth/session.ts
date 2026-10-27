import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/auth";
import type { Actor } from "@/server/accounts";

/** Returns the authenticated actor, or redirects to /login. Use in server components/actions. */
export async function requireActor(): Promise<Actor & { name: string; email: string }> {
  const session = await auth();
  const u = session?.user;
  if (!u?.id || !u.organizationId || !u.role) redirect("/login");
  return {
    userId: u.id,
    organizationId: u.organizationId,
    role: u.role,
    name: u.name ?? "",
    email: u.email ?? "",
  };
}
