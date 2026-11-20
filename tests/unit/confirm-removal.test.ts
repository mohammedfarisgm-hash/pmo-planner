import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Removing an AI provider (its key and its routing) or a role of the stakeholder library took one click (Phase 10, slice
 * B2). The page now asks first (`ConfirmSubmit`), and the server action removes nothing unless the form says the removal
 * was confirmed, so a request that skipped the question removes nothing either.
 */
let locale = "en";
const calls = vi.hoisted(() => ({ removeProvider: 0, deleteEntry: 0 }));

class Redirected extends Error {
  constructor(readonly url: string) {
    super(url);
  }
}
vi.mock("@/i18n/request", () => ({ requestLocale: async () => locale }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  requireActor: async () => ({ userId: "u1", organizationId: "o1", role: "ORG_ADMIN" }),
}));
vi.mock("@/server/ai-admin", () => ({
  removeProviderConfig: vi.fn(async () => {
    calls.removeProvider++;
  }),
  saveProviderConfig: vi.fn(),
  testProviderConnection: vi.fn(),
  listProviderModels: vi.fn(),
  removePricing: vi.fn(),
  saveChain: vi.fn(),
  saveRouting: vi.fn(),
  savePricing: vi.fn(),
}));
vi.mock("@/server/stakeholder-library", () => ({
  deleteLibraryEntry: vi.fn(async () => {
    calls.deleteEntry++;
  }),
  createLibraryEntry: vi.fn(),
  updateLibraryEntry: vi.fn(),
  LibraryValidationError: class extends Error {},
}));

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const whereTo = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (e) {
    if (e instanceof Redirected) return decodeURIComponent(e.url);
    throw e;
  }
  return null;
};

beforeEach(() => {
  calls.removeProvider = 0;
  calls.deleteEntry = 0;
  locale = "en";
});

describe("removing an AI provider", () => {
  it("removes nothing unless the removal was confirmed", async () => {
    const { removeProviderAction } = await import("@/app/(app)/admin/ai/actions");
    await removeProviderAction(form({ providerId: "OLLAMA" }));
    await removeProviderAction(form({ providerId: "OLLAMA", confirmed: "no" }));
    expect(calls.removeProvider).toBe(0);
    await removeProviderAction(form({ providerId: "OLLAMA", confirmed: "yes" }));
    expect(calls.removeProvider).toBe(1);
  });
});

describe("deleting a role of the stakeholder library", () => {
  it("deletes nothing unless the deletion was confirmed, and says why", async () => {
    const { deleteEntryAction } = await import("@/app/(app)/admin/library/actions");
    expect(await whereTo(() => deleteEntryAction(form({ entryId: "e1" })))).toBe(
      "/admin/library?error=Nothing was deleted: confirm the deletion first."
    );
    expect(calls.deleteEntry).toBe(0);
    expect(await whereTo(() => deleteEntryAction(form({ entryId: "e1", confirmed: "yes" })))).toBe(
      "/admin/library?saved=1"
    );
    expect(calls.deleteEntry).toBe(1);
  });
});

describe("the pages ask before they remove", () => {
  const read = (f: string) => fs.readFileSync(f, "utf8");

  it("the provider card and the library page use the two-step control, never a one-click removal", () => {
    const card = read("src/app/(app)/admin/ai/provider-card.tsx");
    const library = read("src/app/(app)/admin/library/page.tsx");
    expect(card).toContain("<ConfirmSubmit");
    expect(card).toContain("formAction={removeProviderAction}");
    expect(library).toContain("<ConfirmSubmit");
    expect(library).toContain("formAction={deleteEntryAction}");
    // a plain submit button pointed at the removal is gone
    expect(card).not.toMatch(/<Button[^>]*formAction=\{removeProviderAction\}/);
    expect(library).not.toMatch(/<Button[^>]*formAction=\{deleteEntryAction\}/);
  });

  it("the confirmation is sent only once the question is shown, in a field of its own", () => {
    const control = read("src/components/confirm-submit.tsx");
    const [first, asked] = control.split("  return (\n    <span");
    // the first button only asks, and nothing it renders carries the confirmation
    expect(first).toMatch(/type="button"[\s\S]*onClick=\{\(\) => setAsking\(true\)\}/);
    expect(first).not.toContain("CONFIRM_FIELD}");
    // the question carries it in a hidden field: a name on the Yes button would be replaced by React with the server
    // action's id and never sent (what made "Yes" remove nothing in the browser)
    expect(asked).toContain('<input type="hidden" name={CONFIRM_FIELD} value={CONFIRM_VALUE} />');
    expect(asked).not.toMatch(/<Button[^>]*name=\{CONFIRM_FIELD\}/);
  });
});
