"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/auth/permissions";
import { TEMPLATE_LIMITS, TemplateFormatError } from "@/lib/templates/schema";
import { SAVED_TEMPLATE_REMINDER, safeBackPath } from "@/lib/templates/view";
import {
  TemplateError,
  duplicateTemplate,
  importTemplate,
  renameTemplate,
  restoreTemplateVersion,
  saveProjectAsTemplate,
  setTemplateArchived,
  setTemplatePublished,
  updateTemplateFromProject,
} from "@/server/templates";

function go(fd: FormData, kind: "saved" | "error", msg: string): never {
  const base = safeBackPath(fd.get("back"));
  const sep = base.includes("?") ? "&" : "?";
  redirect(`${base}${sep}${kind}=${encodeURIComponent(msg)}`);
}

/** Runs a library change; validation and permission problems become a message on the page. */
async function run(fd: FormData, message: string, fn: () => Promise<unknown>): Promise<never> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof ForbiddenError) go(fd, "error", "Not allowed");
    if (e instanceof TemplateError || e instanceof TemplateFormatError) go(fd, "error", e.message);
    throw e;
  }
  revalidatePath("/templates");
  return go(fd, "saved", message);
}

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "");

export async function renameTemplateAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(fd, "Template renamed.", () =>
    renameTemplate(actor, text(fd, "ref"), {
      name: text(fd, "name"),
      description: text(fd, "description"),
    })
  );
}

export async function duplicateTemplateAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(fd, "Copied to your templates.", () =>
    duplicateTemplate(actor, text(fd, "ref"), text(fd, "name") || undefined)
  );
}

export async function archiveTemplateAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const archive = text(fd, "archive") === "1";
  await run(fd, archive ? "Template archived." : "Template restored.", () =>
    setTemplateArchived(actor, text(fd, "ref"), archive)
  );
}

export async function publishTemplateAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const publish = text(fd, "publish") === "1";
  await run(fd, publish ? "Shared with your organization." : "Made private again.", () =>
    setTemplatePublished(actor, text(fd, "ref"), publish)
  );
}

export async function importTemplateAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) go(fd, "error", "Choose a template file.");
  const f = file as File;
  // The size is checked before the file is read.
  if (f.size > TEMPLATE_LIMITS.fileBytes)
    go(
      fd,
      "error",
      `The template file is too large (at most ${Math.round(TEMPLATE_LIMITS.fileBytes / 1000)} KB).`
    );
  await run(fd, "Template imported to your templates.", async () =>
    importTemplate(actor, await f.text())
  );
}

/** "Save as template" on a project: a private template of the signed-in person. */
export async function saveAsTemplateAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(fd, `Saved as a template. Find it under Templates. ${SAVED_TEMPLATE_REMINDER}`, () =>
    saveProjectAsTemplate(actor, text(fd, "projectId"), {
      name: text(fd, "name"),
      description: text(fd, "description"),
    })
  );
}

/** "Update from a project" on a template: its content becomes that project's structure; the old content is kept as a version. */
export async function updateTemplateFromProjectAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(fd, "Template updated. The earlier content is kept in its version history.", () =>
    updateTemplateFromProject(actor, text(fd, "ref"), text(fd, "projectId"), text(fd, "note"))
  );
}

/** Brings an older version back as the current content (a new version). */
export async function restoreTemplateVersionAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(fd, "Version restored as the current content.", () =>
    restoreTemplateVersion(actor, text(fd, "ref"), Number(text(fd, "version")), text(fd, "note"))
  );
}
