import { describe, expect, it, vi } from "vitest";
import { AIConfigError } from "@/lib/ai/errors";

// An AIConfigError (a test-only switch outside test mode) must reach the person as what it is. Every place that catches
// errors around an AI call is either checked here or has no catch at all (docs/PROGRESS.md section 1s lists them).
const MESSAGE = "AI_DEFAULT_PROVIDER=none is a test-only switch and is refused outside test mode.";

vi.mock("@/lib/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1", organizationId: "o1", role: "ORG_ADMIN" } }),
}));
// The reader's language comes from the request (cookie, session), which a unit test does not have. Arabic on purpose:
// an answer is said again in the reader's language on its way out, and a configuration refusal must still arrive as it
// was written (a sentence that is not a known one is never changed).
vi.mock("@/i18n/request", () => ({ requestLocale: async () => "ar" }));
vi.mock("@/lib/auth/session", () => ({
  requireActor: async () => ({ userId: "u1", organizationId: "o1", role: "ORG_ADMIN" }),
}));
vi.mock("@/server/wizard", async (original) => ({
  ...(await original<typeof import("@/server/wizard")>()),
  generateQuestions: vi.fn(async () => {
    throw new AIConfigError(MESSAGE);
  }),
}));
vi.mock("@/server/template-apply", async (original) => ({
  ...(await original<typeof import("@/server/template-apply")>()),
  createProjectFromTemplate: vi.fn(async () => {
    throw new AIConfigError(MESSAGE);
  }),
}));
vi.mock("@/server/exports", async (original) => ({
  ...(await original<typeof import("@/server/exports")>()),
  createExport: vi.fn(async () => {
    throw new AIConfigError(MESSAGE);
  }),
}));

describe("the generation route", () => {
  it("sends the refusal to the browser, not 'Generation failed. Please try again.'", async () => {
    const { POST } = await import("@/app/api/wizard/generate/route");
    const res = await POST(
      new Request("http://localhost/api/wizard/generate", {
        method: "POST",
        body: JSON.stringify({ task: "questions", projectId: "p1" }),
      })
    );
    const lines = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const last = lines.at(-1);
    expect(last).toEqual({ type: "error", error: MESSAGE });
  });
});

describe("the export download route", () => {
  it("answers 503 with the refusal, not a generic 500", async () => {
    const { GET } = await import("@/app/api/projects/[projectId]/export/[format]/route");
    const res = await GET(
      Object.assign(new Request("http://localhost/api/projects/p1/export/pptx"), {
        nextUrl: new URL("http://localhost/api/projects/p1/export/pptx"),
      }) as never,
      { params: Promise.resolve({ projectId: "p1", format: "pptx" }) }
    );
    expect(res.status).toBe(503);
    expect(await res.text()).toBe(MESSAGE);
  });
});

describe("the wizard server action", () => {
  it("returns the refusal as the error, not 'Something went wrong'", async () => {
    const { generateQuestionsAction } = await import("@/app/(app)/projects/wizard-actions");
    const r = await generateQuestionsAction("p1");
    expect(r).toEqual({ ok: false, error: MESSAGE });
  });
});

describe("start from a template, adapted by the AI", () => {
  it("returns the refusal as the error, not 'Something went wrong'", async () => {
    const { createProjectAction } = await import("@/app/(app)/projects/wizard-actions");
    const r = await createProjectAction(
      {
        name: "From a template",
        description: "A two-day conference for 300 attendees.",
        type: "EVENT_CONFERENCE",
        currency: "USD",
        scale: "MEDIUM",
        pmPosition: "Project Manager",
      },
      { ref: "builtin:EVENT_CONFERENCE", tailor: true }
    );
    expect(r).toEqual({ ok: false, error: MESSAGE });
  });
});
