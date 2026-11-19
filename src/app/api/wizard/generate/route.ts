import { z } from "zod";
import { auth } from "@/lib/auth/auth";
import { ForbiddenError } from "@/lib/auth/permissions";
import { AIConfigError, RateLimitError } from "@/lib/ai/errors";
import { PROVIDER_IDS } from "@/lib/ai/types";
import {
  generatePlan,
  generateQuestions,
  regeneratePlanSection,
  PlanValidationError,
} from "@/server/wizard";
import { generateStakeholders, StakeholderValidationError } from "@/server/stakeholders";
import {
  GovernanceError,
  generateCommsPlan,
  generateRaci,
  generateRiskRegister,
} from "@/server/governance";
import type { Actor } from "@/server/accounts";
import { readerLabeller } from "@/server/reader-language";
import { screenLine } from "@/lib/screen-text";

export const runtime = "nodejs";
export const maxDuration = 300;

const bodySchema = z
  .discriminatedUnion("task", [
    z.object({ task: z.literal("questions"), projectId: z.string().min(1).max(100) }),
    z.object({ task: z.literal("plan"), projectId: z.string().min(1).max(100) }),
    z.object({ task: z.literal("stakeholders"), projectId: z.string().min(1).max(100) }),
    z.object({
      task: z.literal("raci"),
      projectId: z.string().min(1).max(100),
      replace: z.boolean().optional(),
    }),
    z.object({
      task: z.literal("risks"),
      projectId: z.string().min(1).max(100),
      replace: z.boolean().optional(),
    }),
    z.object({
      task: z.literal("comms"),
      projectId: z.string().min(1).max(100),
      replace: z.boolean().optional(),
    }),
    z.object({
      task: z.literal("section"),
      projectId: z.string().min(1).max(100),
      mode: z.enum(["regenerate_workstream", "add_activities"]),
      workstreamId: z.string().min(1).max(100),
      request: z.string().max(1000).default(""),
    }),
  ])
  .and(
    z.object({
      override: z
        .object({ providerId: z.enum(PROVIDER_IDS), model: z.string().max(300).optional() })
        .nullable()
        .optional(),
    })
  );

/**
 * Streams generation progress as newline-delimited JSON so the UI can show
 * "Generating workstreams..." while the model works:
 *   {"type":"progress","message":"..."}  ...  {"type":"done", ...result}  |  {"type":"error","error":"..."}
 * Auth is checked here (the proxy only checks a session exists); the service layer then
 * enforces tenant scoping and project edit rights.
 */
export async function POST(request: Request) {
  const session = await auth();
  const u = session?.user;
  if (!u?.id || !u.organizationId || !u.role) return new Response("Unauthorized", { status: 401 });
  const actor: Actor = { userId: u.id, organizationId: u.organizationId, role: u.role };

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  // The services write progress lines, notices and refusals in English: each line is said in the reader's language.
  const L = await readerLabeller();
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: object) =>
        controller.enqueue(encoder.encode(JSON.stringify(screenLine(obj, L)) + "\n"));
      const opts = {
        override: body.override ?? null,
        signal: request.signal,
        onProgress: (message: string) => send({ type: "progress", message }),
      };
      try {
        if (body.task === "questions") {
          send({ type: "progress", message: "Reviewing your intake..." });
          const r = await generateQuestions(actor, body.projectId, opts);
          send({ type: "done", source: r.source, notice: r.notice?.message ?? null });
        } else if (body.task === "stakeholders") {
          const r = await generateStakeholders(actor, body.projectId, opts);
          send({
            type: "done",
            source: r.source,
            notice: r.notice?.message ?? null,
            repairs: r.notes,
            added: r.added,
          });
        } else if (body.task === "raci" || body.task === "risks" || body.task === "comms") {
          const gen =
            body.task === "raci"
              ? generateRaci
              : body.task === "risks"
                ? generateRiskRegister
                : generateCommsPlan;
          const r = await gen(actor, body.projectId, { ...opts, replace: body.replace });
          send({
            type: "done",
            source: r.source,
            notice: r.notice,
            repairs: r.notes,
            added: r.added,
          });
        } else if (body.task === "plan") {
          const r = await generatePlan(actor, body.projectId, opts);
          send({
            type: "done",
            source: r.source,
            notice: r.notice?.message ?? null,
            repairs: r.repairs,
          });
        } else {
          send({
            type: "progress",
            message:
              body.mode === "add_activities"
                ? "Adding activities..."
                : "Regenerating this workstream...",
          });
          const r = await regeneratePlanSection(
            actor,
            body.projectId,
            { mode: body.mode, workstreamId: body.workstreamId, request: body.request },
            opts
          );
          send({
            type: "done",
            source: r.source,
            notice: r.notice?.message ?? null,
            repairs: r.repairs,
            plan: r.plan,
          });
        }
      } catch (e) {
        if (e instanceof ForbiddenError)
          send({ type: "error", error: "You do not have permission to do that." });
        else if (e instanceof RateLimitError) send({ type: "error", error: e.message });
        // A misconfigured AI setting (a test-only switch outside test mode) says what is wrong, loudly, in the UI too.
        else if (e instanceof AIConfigError) {
          console.error("AI configuration refused:", e.message);
          send({ type: "error", error: e.message });
        } else if (
          e instanceof PlanValidationError ||
          e instanceof StakeholderValidationError ||
          e instanceof GovernanceError
        )
          send({ type: "error", error: e.message });
        else {
          console.error("generation failed:", e);
          send({ type: "error", error: "Generation failed. Please try again." });
        }
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
  });
}
