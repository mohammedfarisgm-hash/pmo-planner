import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth/auth";
import { ForbiddenError } from "@/lib/auth/permissions";
import { contentDisposition } from "@/lib/exports/sanitize";
import { TemplateFormatError } from "@/lib/templates/schema";
import { TemplateError, exportTemplate } from "@/server/templates";
import type { Actor } from "@/server/accounts";

export const runtime = "nodejs";

/**
 * Downloads a template as JSON: /api/templates/<id or builtin:TYPE>/export. The proxy only checks that a session exists;
 * the service layer enforces `template:use`, the organization and the template's visibility. Anything the actor may not
 * see is a plain 404, the same as a template that does not exist.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  const session = await auth();
  const u = session?.user;
  if (!u?.id || !u.organizationId || !u.role) return new Response("Unauthorized", { status: 401 });
  const actor: Actor = { userId: u.id, organizationId: u.organizationId, role: u.role };
  const { ref } = await params;
  try {
    const file = await exportTemplate(actor, decodeURIComponent(ref));
    return new Response(new Uint8Array(file.body), {
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": contentDisposition(file.fileName),
        "Content-Length": String(file.body.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof ForbiddenError) return new Response("Not found", { status: 404 });
    if (e instanceof TemplateError || e instanceof TemplateFormatError)
      return new Response(e.message, { status: 400 });
    console.error("template export failed:", e);
    return new Response("The template could not be exported.", { status: 500 });
  }
}
