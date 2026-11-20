"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import { isConfirmed } from "@/lib/confirm";
import { ForbiddenError } from "@/lib/auth/permissions";
import {
  createLibraryEntry,
  deleteLibraryEntry,
  LibraryValidationError,
  updateLibraryEntry,
} from "@/server/stakeholder-library";

function back(kind: "saved" | "error", msg = "1"): never {
  redirect(`/admin/library?${kind}=${encodeURIComponent(msg)}`);
}

/** Runs a library change; validation and permission problems become a message on the page. */
async function run(fn: () => Promise<unknown>): Promise<never> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof LibraryValidationError) back("error", e.message);
    if (e instanceof ForbiddenError) back("error", "Not allowed");
    throw e;
  }
  revalidatePath("/admin/library");
  return back("saved");
}

const fields = (fd: FormData) => ({
  roleName: String(fd.get("roleName") ?? ""),
  isExternal: fd.get("isExternal") === "on",
  defaultConcerns: String(fd.get("defaultConcerns") ?? ""),
});

export async function createEntryAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(() => createLibraryEntry(actor, fields(fd)));
}

export async function updateEntryAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await run(() => updateLibraryEntry(actor, String(fd.get("entryId")), fields(fd)));
}

/** Deletes a role of the library, only once the page has asked and the person said yes. */
export async function deleteEntryAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  if (!isConfirmed(fd)) back("error", "Nothing was deleted: confirm the deletion first.");
  await run(() => deleteLibraryEntry(actor, String(fd.get("entryId"))));
}
