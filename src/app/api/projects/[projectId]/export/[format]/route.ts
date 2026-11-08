import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth/auth";
import { ForbiddenError } from "@/lib/auth/permissions";
import { AIConfigError } from "@/lib/ai/errors";
import { contentDisposition } from "@/lib/exports/sanitize";
import { isExportLang } from "@/lib/exports/lang";
import { ExportError, createExport, isExportFormat } from "@/server/exports";
import type { Actor } from "@/server/accounts";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Downloads one export: /api/projects/<id>/export/<excel|pdf|pptx|msproject|csv>[?table=<name>][&lang=ar].
 * English is the default; `lang=ar` gives the Arabic version (an unknown language is a 400, never a silent English file).
 * The proxy only checks that a session exists; this route turns it into an actor and the service layer then
 * enforces tenant scoping and the project's `project:export` permission. Anything the actor may not see is a
 * plain 404, the same as a project that does not exist.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; format: string }> }
) {
  const session = await auth();
  const u = session?.user;
  if (!u?.id || !u.organizationId || !u.role) return new Response("Unauthorized", { status: 401 });
  const actor: Actor = { userId: u.id, organizationId: u.organizationId, role: u.role };
  const { projectId, format } = await params;
  if (!isExportFormat(format)) return new Response("Unknown export format", { status: 404 });
  const langParam = request.nextUrl.searchParams.get("lang");
  if (langParam !== null && !isExportLang(langParam))
    return new Response("Unknown language. Use en or ar.", { status: 400 });
  try {
    const file = await createExport(actor, projectId, format, {
      table: request.nextUrl.searchParams.get("table") ?? undefined,
      lang: langParam ?? undefined,
    });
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
    if (e instanceof ExportError) return new Response(e.message, { status: 400 });
    // A misconfigured AI setting is a server problem that must be visible, not a generic failure.
    if (e instanceof AIConfigError) {
      console.error("AI configuration refused:", e.message);
      return new Response(e.message, { status: 503 });
    }
    console.error("export failed:", e);
    return new Response("The export could not be created.", { status: 500 });
  }
}
