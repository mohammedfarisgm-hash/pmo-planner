# CLAUDE.md — PMO Planner

This file is the living architecture and conventions reference for this
codebase. Keep it updated at the end of every phase.

## 1. What this is

A multi-tenant, AI-assisted project planning web app for Project Managers in
private-sector organizations. A PM describes a project/event in plain
language; the app produces a full PMI/PMBOK-aligned plan — WBS, stakeholders,
RACI, risks, communication plan — and a deterministic, working-day schedule
that fits a given start/finish window, ending in an approved baseline that
can be tracked, re-planned, and exported.

Full functional spec: see the original build brief (project creation
wizard, AI capabilities, scheduling engine, features, data model, screens,
phases, acceptance criteria). This document captures the *as-built*
architecture and the conventions every contributor (human or AI) must
follow.

## 2. Tech stack (as built)

| Concern | Choice | Notes |
|---|---|---|
| Framework | Next.js 16 (App Router), TypeScript strict | See §3 "Next.js 16 conventions" below — this version has real breaking changes vs. older docs/training data. |
| UI | Tailwind CSS v4 + shadcn/ui (`base-nova` style, `@base-ui/react`), lucide-react, Recharts | See §4 "shadcn/ui conventions". |
| Gantt | `gantt-task-react`, wrapped in `src/components/gantt/` | Only maintained Gantt libs declare a React 18 peer dep; see §5 "Known dependency tradeoffs". |
| Database | PostgreSQL + Prisma ORM **v6** (not v7) | See §5 — Prisma 7's breaking changes aren't yet compatible with `@auth/prisma-adapter` and broader tooling. |
| Auth | Auth.js (NextAuth) v5 beta, email/password (bcryptjs) + optional Google / Microsoft Entra ID | `src/lib/auth/`. |
| AI | Provider-agnostic layer, server-only, `/lib/ai/` | `@anthropic-ai/sdk`, `openai`, `@google/genai`, AWS Bedrock SDKs, OpenRouter (OpenAI-compatible), Ollama (OpenAI-compatible), Mock. |
| Validation | Zod v4 | Every API input and every AI output. |
| Secrets | AES-256-GCM via Node `crypto`, key from `ENCRYPTION_KEY` | `src/lib/crypto/encryption.ts`. |
| Exports | `exceljs`, `pptxgenjs`, `@react-pdf/renderer`, custom XML/CSV writers | `src/lib/exports/`. |
| i18n | `next-intl`, English default + Arabic/RTL | `messages/en.json`, `messages/ar.json`. |
| Testing | Vitest (unit — scheduler, AI adapters, crypto), Playwright (E2E) | `tests/unit/`, `tests/e2e/`. |
| DevOps | Docker Compose (app + Postgres, optional Ollama profile), `.env.example`, seed script | `docker-compose.yml`, `Dockerfile`, `prisma/seed.ts`. |

## 3. Next.js 16 conventions (read before writing App Router code)

Next.js 16 ships with `node_modules/next/dist/docs/` — **always check those
version-matched docs** before assuming App Router behavior from training
data. Key differences from Next.js 13–15 that affect this codebase:

- **`proxy.ts`, not `middleware.ts`.** The file and exported function are
  both renamed (`export function proxy(request)`). We use this for
  tenant/session/locale routing guards.
- **Async Request APIs are fully async, no sync fallback.** `params`,
  `searchParams`, `cookies()`, `headers()`, `draftMode()` are all
  `Promise`-based in Server Components, layouts, route handlers, and
  generated metadata/image functions. Always `await` them.
- **No `next lint`.** Lint via the ESLint CLI directly: `npm run lint` runs
  `eslint .` using the flat config in `eslint.config.mjs`
  (`eslint-config-next`'s flat presets).
- **Turbopack is the default** for both `next dev` and `next build`. We do
  not use a custom Webpack config.
- **We disable Cache Components / PPR** (`cacheComponents`,
  `partialPrefetching` are *not* set in `next.config.ts`, even though the
  scaffold enabled them by default). Rationale: this app is almost entirely
  per-organization, DB-driven, dynamic content; adopting the
  cache-boundaries-everywhere model would add complexity with no benefit for
  a multi-tenant SaaS where nothing should be cached across tenants by
  default. Revisit only if a specific route needs aggressive caching.
- `next.config.ts` sets `output: "standalone"` for the Docker image.

## 4. shadcn/ui conventions

This project was initialized with the **current (`base-nova`) shadcn/ui
style**, which differs from older shadcn tutorials/training data:

- Primitives are built on **`@base-ui/react`**, not `@radix-ui/react-*`
  directly (though some individual Radix packages are still pulled in as
  transitive deps by specific components).
- Class-name merging uses the **`cn` npm package** (a compiled
  clsx+tailwind-merge replacement), imported as `import { cn } from
"@/lib/utils"` — `src/lib/utils.ts` re-exports it. Don't hand-roll
  clsx/tailwind-merge call sites.
- **Forms use the `Field` / `FieldLabel` / `FieldError` / `FieldGroup`
  components** (`src/components/ui/field.tsx`) composed directly with
  `react-hook-form`'s `useForm()` — **not** the older `Form` / `FormField` /
  `useFormField` wrapper pattern from classic shadcn docs. Example pattern:

  ```tsx
  const form = useForm<Schema>({ resolver: zodResolver(schema) });
  <FieldGroup>
    <Field>
      <FieldLabel htmlFor="name">Name</FieldLabel>
      <Input id="name" {...form.register("name")} />
      <FieldError errors={[form.formState.errors.name]} />
    </Field>
  </FieldGroup>
  ```

- Add components via `npx shadcn@latest add <name>` (the CLI writes into
  `src/components/ui/`); don't hand-copy from the classic shadcn docs site
  without checking the installed version's actual output first.
- `src/components/ui/**` is excluded from ESLint and treated as
  generated/vendored code — do not hand-edit beyond what the CLI produces,
  except for the `form.tsx`-style files we had to hand-fetch (see git log
  for why, if ever relevant).

## 5. Known dependency tradeoffs

- **`.npmrc` sets `legacy-peer-deps=true`** project-wide. Both maintained
  Gantt libraries we evaluated (`gantt-task-react`, `wx-react-gantt`)
  currently declare a strict `react: ^18.x` peer dependency, while Next.js
  16 requires React 19. React 19 is backward compatible for the
  non-concurrent-feature APIs these libraries use, so this is a pragmatic
  tradeoff, not a correctness issue — but re-check peer deps when upgrading
  either the Gantt library or React.
- **Prisma is pinned to v6.x, not the newly-released v7.** Prisma 7
  introduces a required custom client output path, a new
  `prisma.config.ts`, and drops the classic `@prisma/client` default
  import — the ecosystem (`@auth/prisma-adapter`, most tutorials/tooling)
  hasn't caught up yet. Revisit this pin periodically.
- Node.js: developed against Node 22 LTS (Next 16 requires >= 20.9).

## 6. Multi-tenancy (critical — read before touching any query)

Every Organization is an isolated workspace. **No query may ever cross an
organization boundary.** Two layers of defense:

1. **Explicit scoping in every route handler / server action.** Always pass
   `organizationId` (from the authenticated session) into whatever query
   you write. This is the primary mechanism and the one to default to.
2. **`forOrg(organizationId)` Prisma Client Extension**
   (`src/lib/db/tenant.ts`) as defense-in-depth. It auto-injects
   `organizationId` into `where`/`data` for models that carry that column
   directly (`Project`, `Membership`, `Calendar`,
   `StakeholderLibraryEntry`, `Template`, `TemplateUse`, `AIProviderConfig`,
   `AIModelPricing`, `AICapabilityRouting`, `AIGenerationLog`, `AuditLog`).
   Use `forOrg(session.organizationId).project.findMany()` instead of the
   raw `prisma` client in application code for these models.
3. **For models that hang off a `Project` instead of carrying
   `organizationId` directly** (Activity, Workstream, Stakeholder,
   Dependency, Risk, RaciAssignment, CommPlanItem, Baseline,
   ProgressUpdate, Comment) — load the project first with
   `loadProjectAccess(actor, projectId)` (`src/server/projects.ts`): it
   finds it through `forOrg` and throws the same `ForbiddenError` for a
   missing project and another organization's (no oracle). Then check the
   permission (`assertProjectPermission`), or use `loadEditable`
   (`src/server/wizard.ts`) for plan edits, and check that every child id
   the client sent belongs to that project (as `savePlan` and the register
   saves do).
4. **Only services touch the database.** Pages, layouts, route handlers,
   server actions and components call a service in `src/server/` and never
   import `src/lib/db/` or the Prisma client (types excepted):
   `tests/unit/page-data-access.test.ts` refuses it. Services also use the
   raw `prisma` client (`src/lib/db/prisma.ts`), always with the actor's
   `organizationId` in the query (item 1) or after `loadProjectAccess`. It
   is also what NextAuth's Prisma adapter (before an org context exists),
   migrations and `prisma/seed.ts` use.

Every create/update/delete must also write an `AuditLog` row (who, what,
when, before/after). AI settings changes are logged but credential/key
*values* are never written to `AuditLog.before`/`after` — only metadata
(provider enabled/disabled, model changed, etc.).

## 7. AI layer rules

- **No AI model name is ever hardcoded** anywhere in `src/`, `prisma/`,
  `tests/`, or docs. Model IDs always come from `AIProviderConfig` /
  `AICapabilityRouting` (DB) or env vars, read at runtime. Enforced by
  `npm run check:no-hardcoded-models` (`scripts/check-no-hardcoded-models.mjs`),
  which is part of `npm run ci`.
- Priority for resolving provider+model: **org DB settings → env vars →
  Mock provider (dev only; never silently used in production — if nothing
  is configured in production, AI features show "Configure an AI provider"
  and the wizard still works via built-in templates)**.
- All AI calls are server-side only (route handlers / server actions under
  `src/lib/ai/`). Keys never reach the client.
- Every provider adapter in `src/lib/ai/providers/` implements the same
  `LLMProvider` interface (`listModels`, `testConnection`,
  `generateStructured`, `stream`). Structured output uses each provider's
  native mechanism; Zod schemas in `src/lib/ai/schema/` are converted to
  JSON Schema once and reused.
- Every capability in `src/lib/ai/capabilities/` validates its output
  against a Zod schema, retries up to 2x on validation failure (sending the
  error back to the model), then falls through the org's fallback chain,
  then to the matching built-in template in `src/lib/templates/`.
- Every AI call is logged to `AIGenerationLog` (provider, model, prompt
  version, tokens, cost, latency, success, fallback used).
- **The AI never calculates dates.** It proposes structure, durations
  (O/M/P), and dependencies; `src/lib/scheduler/` computes all dates.
- Adapter contract tests run against the Mock provider in CI. Live
  per-provider tests run only when the matching env key is present
  locally — never in CI by default.

## 8. Scheduling engine rules

Pure TypeScript, `src/lib/scheduler/`, no AI, unit-tested to ≥90% coverage.
See module docstrings for the calendar, CPM, PERT, fit-to-window, gates, and
re-plan/diff algorithms. Key invariants:

- No activity is ever scheduled on a weekend day (configurable, default
  Fri+Sat) or a holiday/blackout date.
- Circular dependencies are detected and rejected with an error naming the
  cycle before any scheduling is attempted.
- The baseline is immutable once set; re-baselining requires a reason and
  is logged.

## 9. Folder structure

Legend: `[built]` exists today, `[planned]` not yet created. The routes are
NOT under a `[locale]` segment yet (i18n is Phase 10).

```
src/
  proxy.ts                [built]   auth gate (Next 16 `proxy`, formerly middleware)
  app/
    (auth)/               [built]   login, signup, server actions
    (app)/                [built]   dashboard, my-tasks, admin/users, admin/ai (+usage), admin/settings,
                                    projects/new, projects/[projectId]/wizard/[step],
                                    projects/[projectId]/(workspace)/ (dashboard, gantt, progress,
                                    history, changes, team)
    api/                  [built]   auth/[...nextauth], wizard/generate (NDJSON stream),
                                    projects/[projectId]/export/[format] (downloads)
  components/
    ui/                   [built]   shadcn/ui primitives (generated; see §4)
    wizard/               [built]   shell, intake form, questions, WBS editor, hooks
    gantt/                [built]   gantt-chart.tsx (our wrapper around gantt-task-react)
    tracking/             [built]   project-gantt, progress-table, baseline-history, replan-panel, change-list
    change/               [built]   change-request-form, change-request-card, impact-view
    stakeholders/         [built]   power-interest-grid.tsx
    raci/, risks/, comms/ [built]   raci-grid, risk-register (+heat map), comm-plan (+meeting timeline)
    charts/               [planned] empty dir
  lib/
    ai/                   [built]   providers/, capabilities/ (+fixtures, context),
                                    prompts/, schema/, orchestrator, config, cost, rate-limit
    plan/                 [built]   types, ops, graph, standard (PMBOK), from-ai,
                                    questions, project-types, templates/ (13 built-ins)
    auth/                 [built]   auth.ts, permissions.ts, session.ts
    crypto/, db/, audit/  [built]   encryption; prisma client + forOrg (tenant); audit writer
    scheduler/            [built]   calendar, schedule (CPM), fit, options, replan, forecast,
                                    reschedule, view-types
    baseline/, progress/  [built]   readiness + snapshot; rules, metrics (SPI, RAG), health, gantt-rows, view-types
    change/               [built]   ops (request operations, pure apply), impact, view-types
    clock.ts              [built]   the one source of "today" (injectable)
    raci/, risks/, comms/ [built]   pure models, from-ai mappers, template fallbacks and repair
    exports/              [built]   model (ExportModel), sanitize (formula escaping, file names), tables, status-facts,
                                    csv/, excel/, pdf/ (react-pdf), pptx/ (pptxgenjs), msproject-xml/
  server/                 [built]   accounts, projects, wizard, ai-admin, stakeholders, schedule,
                                    governance (RACI, risks, comms), baseline, tracking,
                                    change-control, project-health, exports (take an Actor)
prisma/                   schema.prisma, seed.ts, migrations/ (19 so far)
tests/
  unit/                   Vitest: plan, ai, auth, audit, crypto (no DB)
  integration/            Vitest against real Postgres (tenant isolation, ai-admin, wizard)
  e2e/                    Playwright: smoke + wizard flow (full flow lands in Phase 10)
  helpers/                fake-ai-server (OpenAI/Anthropic/Gemini wire formats), server-only stub
messages/                 en.json, ar.json (placeholder stubs; next-intl not wired yet)
docs/PROGRESS.md          phase history, decisions, known bugs, next steps
scripts/                  ci-test.sh, check-no-hardcoded-models.mjs, local-db.mjs
```

## 10. Coding conventions

- TypeScript strict mode everywhere; no `any` without a comment justifying
  it.
- Every Prisma query in application code lives in a service and is scoped
  by the actor's `organizationId`, `forOrg()` or `loadProjectAccess` — see
  §6. Code review should reject a raw `prisma.<tenantModel>.findMany()`
  without the organization in it; a database import in a page, route
  handler, action or component fails a test.
- A file that a guide names must exist (`tests/unit/ops-docs.test.ts`
  reads CLAUDE.md, README and the guides in `docs/`): when you remove or
  move a file, correct the guides in the same change.
- Every API input and AI output is validated with Zod before use.
- Conventional commits (`feat:`, `fix:`, `chore:`, `test:`, `docs:`, ...).
- Run `npm run ci` (format, typecheck, lint, hardcoded-model guard, Prisma
  validate+generate, unit tests w/ coverage, integration tests, Playwright)
  before considering a phase done. Integration and E2E need PostgreSQL
  (`npm run db:local`, or Docker Compose) and a seeded DB. Use
  `SKIP_INTEGRATION=1` / `SKIP_E2E=1` only when those are unavailable, and say
  so in the phase summary.
- Source files over a few dozen lines: write them with the editor tool, not
  bash heredocs (they get truncated here). After Prettier has run, prefer the
  edit tool over `sed` for patches.
- Security-relevant guards must have a test that fails when the guard is
  removed (mutation-check it once by hand, as done for `savePlan`).
- Always read `docs/PROGRESS.md` ("Known bugs" and "What Phase N should start
  with") before starting a phase, and update it at the end of each phase.

## 11. Environment / sandbox notes (development history)

The sandbox this project was built in had no Docker and no admin rights.
Node.js 22 is a portable install at `C:\Users\kille\tools\node-v22.14.0-win-x64`
and is NOT on the default PATH: run
`export PATH="/c/Users/kille/tools/node-v22.14.0-win-x64:$PATH"` in each new
bash session. PostgreSQL runs through `npm run db:local` (embedded Postgres,
UTF-8, port 54329) and does not auto-start. Playwright Chromium is installed.

**Docker Compose and the Dockerfile have never been run.** They are
schema/config-valid only, and there is a known defect: the image does not
apply migrations (see `docs/PROGRESS.md`, bug 1). Fix and test on a machine
with Docker before relying on them.

Verified live here: real Postgres (migrations, seed, integration tests), the
running Next app (login, RBAC, key-secrecy scan), and real Chromium (Playwright).
NOT verified: any real AI provider (adapters were tested against a local fake
server; Bedrock only by construction checks), Google/Entra SSO, Docker.

## 12. Build phases status

Detailed history, decisions, known bugs and the next-phase starting point are in
`docs/PROGRESS.md`. Keep this checklist and that file in sync at the end of each phase.

- [x] Phase 0 — scaffolding, Docker, Prisma schema, CLAUDE.md, lint/format, CI script
- [x] Phase 1 — auth (Auth.js v5 JWT + credentials; SSO only for pre-provisioned users), RBAC (`src/lib/auth/permissions.ts`), `proxy.ts` auth gate, audit log with secret redaction, seed, cross-org isolation tests
- [x] Phase 2 — AI provider layer: 8 adapters (OpenAI-compatible x4, Anthropic, Gemini, Bedrock, Mock), orchestrator (validation retries, fallback chain, template fallback, caps, rate limits, usage log), encrypted keys, Admin AI UI
- [x] Phase 3 — wizard Steps 1-3 (intake with autosave, clarifying questions, WBS generation + editor), 13 built-in templates, PMBOK standard items/gates enforcement
- [x] Pre-Phase-4 hardening — Docker migrations, AUTH_URL, savePlan standard-item enforcement, live-test script, org settings/onboarding/calendars/team/theme (see section 16)
- [x] Phase 4 — stakeholders (library, AI suggestions, power/interest grid; see section 18)
- [x] Phase 5 — scheduling engine + unit tests, calendar, Steps 5–6, Gantt, feasibility warning (see section 19)
- [x] Phase 6 — RACI, risk register + heat map, communication plan, wizard Step 7 (see section 20)
- [x] Phase 7 — Approve & Baseline, progress tracking, dashboard, auto re-planning diff, drag-to-reschedule, Milestones and Gates tab (see section 21)
- [x] Phase 8 — exports (Excel with Change Log, PDF plan, PowerPoint status deck, MS Project XML, CSV; see section 23)
- [x] Phase 9 — template library (save as template, library page, start from template with optional AI tailoring, JSON export and import; see section 26)
- [~] Phase 10 — accessibility, performance, full-flow E2E, sign-in lockout, Arabic exports and housekeeping are done (sections 27-33); Arabic for every screen is done (slices 7a-7d) and so is what services, rules and server actions write for them (7e, 7f); the final clean-up is done (docs/PROGRESS.md sections 1at and 1au); what is left is in docs/PROGRESS.md "RESUME HERE" (repair notes after a generation, the Gantt features, per-workstream buffer, things only the owner can check)

## 13. Phase 1 notes

- **One user = one organization.** `Membership.userId` is unique. `User.organizationId` and the single `Membership` row must agree; `Membership.role` is the org role.
- **Auth:** Auth.js v5, JWT sessions (12h). Role and org are re-read from the DB in the `jwt` callback on every request, so role changes apply immediately. Google / Entra ID only sign in users that an Org Admin already created (matching email); SSO never creates an org.
- **Authorization layers:** `proxy.ts` only checks a session exists. Real checks live in `src/server/*` services (`assertOrgPermission`, `loadProjectAccess` + `assertProjectPermission`). Foreign and missing project ids return the same `ForbiddenError`.
- **Service layer pattern:** `src/server/*.ts` take an `Actor {userId, organizationId, role}` as the first argument. Server actions / route handlers call `requireActor()` then a service. Never query tenant data directly from a page.
- **Audit:** `writeAudit()` in `src/lib/audit/audit.ts` redacts any key matching password/secret/token/apiKey/credentials. Pass the transaction client so the audit row commits atomically with the change.
- **Local database without Docker:** `npm run db:local` starts embedded Postgres (UTF8) on port 54329. Point `DATABASE_URL` at it. Docker Compose remains the real target.
- **Tests:** `npm test` = pure unit tests (no DB). `npm run test:integration` = real-DB tenant isolation tests. `npm run ci` runs both (`SKIP_INTEGRATION=1`, `SKIP_E2E=1` to skip).
- **Seed:** `npm run db:seed` (idempotent). Logins admin@/pm@/member@/viewer@demo.test, password `Demo1234!`. Demo only; change before any real deployment.
- **Known limits:** no email verification or password reset (needs an email provider decision; deferred). The sign-in rate limit and lockout are done (section 28).

## 14. Phase 2 notes (AI layer)

- **Layout:** `src/lib/ai/` — `types.ts` (interface), `providers/` (one file per SDK; `openai-compatible.ts` serves OpenAI, Azure, OpenRouter, Ollama), `config.ts` (resolve chain: DB routing -> org default/`chainOrder` -> env -> Mock non-production only), `orchestrator.ts` (`runCapability`), `cost.ts`, `rate-limit.ts`, `json.ts` (Zod 4 `z.toJSONSchema`, no extra package). Admin logic is `src/server/ai-admin.ts`; UI is `src/app/(app)/admin/ai/`.
- **Capabilities (Phase 3+) must call `runCapability`**, never a provider directly. It owns retries (up to 2 validation retries with the error sent back), fallback, template fallback, caps, rate limits and `AIGenerationLog`. Pass a `template()` that returns the built-in result.
- **Schemas:** use `.nullable()` instead of `.optional()` in capability output schemas so strict structured-output modes accept them.
- **Structured output per provider:** OpenAI/Azure/OpenRouter `json_schema` (auto-degrades to JSON prompting if rejected); Ollama `json_object` + schema in prompt; Anthropic and Bedrock forced tool call (non-object schemas are wrapped as `{result}`); Gemini `responseJsonSchema`.
- **Secrets:** credentials are one AES-256-GCM blob in `encryptedCredentials`; the UI gets only `ProviderConfigView` (hint like `sk-a...wxyz`). Blank key on save keeps the stored key. `redactSecrets` also protects the audit log. Provider error text is scrubbed of the keys.
- **Env bootstrap needs a model:** an env provider is used only if its `*_MODEL` (or Azure deployment) is set. We never guess a model.
- **Costs:** only from admin-entered `AIModelPricing`; no price means tokens logged, cost null.
- **Rate limit** (default 10/user/min, 60/org/min via env) uses a `RateLimitStore` interface in `src/lib/ai/rate-limit.ts`; the default store is in-memory (single instance). For several instances, implement `get`/`increment` on Redis and call `setRateLimitStore()`; callers (`enforceRateLimit`, async) do not change.
- **Tests:** `tests/unit/ai/provider-contract.test.ts` runs the real SDK adapters over HTTP against `tests/helpers/fake-ai-server.ts` (OpenAI, Anthropic and Gemini wire formats). Bedrock has no fake server; it is covered by construction/region checks only, so **Bedrock and live provider behavior are unverified until run with real credentials**. Integration tests (`tests/integration/ai-admin.test.ts`) cover encryption at rest, switching provider/model with no code change, routing, fallback, caps and usage.
- **Mock provider** uses `registerMockFixture(capability, fn)`; Phase 3 capabilities register their fixtures there.

## 15. Phase 3 notes (wizard Steps 1-3)

- **Plan model:** `src/lib/plan/` is pure and shared by editor, server and (Phase 5) scheduler. `types.ts` (Plan/PlanActivity, Zod `planSchema`), `ops.ts` (immutable edit ops, `renumber`, `validatePlan`, PERT, id remap), `graph.ts` (cycle detection), `standard.ts` (PMBOK items + gates), `from-ai.ts` (untrusted model output -> plan, with repairs), `templates/` (13 built-ins), `questions.ts` (no-AI fallback questions). No dates anywhere in this model.
- **WBS codes are derived** from tree position by `renumber()`; never hand-edited. Every op returns a renumbered plan.
- **PMBOK enforcement:** `ensureStandardItems` adds any missing standard artifact and the 4 gates (Charter Sign-off, Plan Approval, Go-Live Approval, Closure Sign-off) and wires the gate chain, for AI output and templates alike. `Activity.standardKey` marks them: they can be renamed/edited but not deleted, and the server takes `standardKey` from the DB, never from the client.
- **AI output is untrusted.** The orchestrator has a `finalize` hook: convert + domain-validate after Zod; a throw there is re-prompted like a schema error. `planFromAI` drops unknown/self dependencies, breaks cycles (reports each repair), fixes inverted durations, and de-duplicates keys. Capability schemas address activities by model-invented `key`, never ids.
- **savePlan security:** payload ids must belong to the project (foreign id -> Forbidden), `new-` ids get server ids, full re-validation incl. cycles, standard items cannot be removed. Mutation-tested: removing each guard makes a test fail.
- **Wizard rules:** editing allowed only in DRAFT/PLANNING; `wizardStep` is a high-water mark (URL can't skip ahead); a foreign or missing project is a 404.
- **Streaming:** `POST /api/wizard/generate` streams NDJSON progress (`useGenerate`). Autosave is `useAutosave` (debounced, serialised, `beforeunload` warning while unsaved).
- **Prompts** live in `src/lib/ai/prompts/` with a version string logged as `promptVersion`.
- **Mock provider** serves fixtures registered in `capabilities/fixtures.ts` through the real conversion pipeline.
- **Known limits:** drag-and-drop reordering is implemented (dnd-kit) and its underlying `moveActivity` is unit-tested, and the drag gesture is covered by a real-pointer browser test in `tests/e2e/wizard.spec.ts`. Steps 4-7 are placeholders. The 13 templates are my own authoring, not reviewed by a domain expert. "Regenerate with..." (per-generation provider override) is supported by the API/orchestrator but has no UI control yet.

## 16. Pre-Phase-4 hardening notes

- **Environment variable is `AUTH_URL`** (Auth.js v5), not `NEXTAUTH_URL`.
- **Docker:** `scripts/docker-entrypoint.sh` runs `prisma migrate deploy` (CLI installed standalone in `/prisma-cli`) and then the server. `.dockerignore` keeps `.env` out of the build. Docker itself has not been run on the dev machine; verify `docker compose up` on a fresh volume on a host that has it.
- **Never commit or ask for API keys.** Real keys live only in the developer's local `.env` (gitignored). `npm run test:live` exercises only providers whose key and model are in the environment, and is not part of `npm run ci`.
- **Org settings** (`src/server/org-settings.ts`, `src/lib/org/settings.ts`): `quadrantThreshold` (default 4, range 2-5) is the power/interest score counted as "high"; Phase 4 must pass it into the quadrant function. Permission `org:manage_settings` is Org Admin only. Logos are PNG/JPEG/WebP data URLs (no SVG), size- and magic-byte-checked, and never written to the audit log.
- **Calendars/holidays** (`src/server/calendars.ts`): holidays are stored as UTC-midnight calendar days; read them as `YYYY-MM-DD`, never through local time. A calendar in use by a project, or the last calendar, cannot be deleted.
- **Team** (`src/server/team.ts`): project creation adds an OWNER `ProjectMember` row; the team list excludes it and it cannot be edited or removed. Members must belong to the same organization.
- **Onboarding:** `Organization.onboardingCompletedAt`; signup redirects to `/onboarding`, which is fully skippable.
- **Tests:** E2E tests clean up what they create; `tests/e2e/admin.spec.ts` also scans every response for a canary API key. Use a stable `id` on every `DndContext` (avoids a hydration mismatch).

## 17. Real-provider notes (Gemini trial)

- **Gemini rejects schemas with many bounds** (HTTP 400, no detail). The adapter sends a sanitized schema (`providers/sanitize-for-gemini.ts`): bounds removed from the request, kept as description hints, and the answer is always validated against the full Zod schema. New capability schemas under `src/lib/ai/schema/` are covered by the sanitizer tests automatically; keep them `.nullable()`, never `.optional()`.
- **429 and 503 are retried with backoff** inside the orchestrator (`src/lib/ai/retry.ts`, `AI_RETRY_*` env vars) and are not validation failures. A provider asking for a very long wait (daily quota) falls through to the next provider immediately.
- **Tests must never reach a real provider.** Unit and integration setups blank all provider variables (`tests/helpers/clear-provider-env.ts`); the Playwright dev server gets blank ones; only `npm run test:live` uses real keys from `.env`. File names containing `gemini-` followed by letters trip the hardcoded-model guard; name helpers `...-for-gemini` instead.
- **Standard-item matching** (`src/lib/plan/standard-match.ts`): an AI activity is adopted as a PMBOK standard item by exact name or a known alias after stripping leading action verbs, never by substring, and never across gate/artifact. A real model's new wording for a standard item shows up as a duplicate; add the alias and a test built from the real name. The WBS prompt (`generate-wbs@2`) also asks for the exact standard names.

## 18. Phase 4 notes (stakeholders)

- **Layout:** `src/lib/stakeholders/` (`model.ts` pure rules, `suggest.ts` defaults/fallback/AI mapping), `src/lib/ai/schema/stakeholders.ts` + `prompts/stakeholders.ts` + `capabilities/stakeholders.ts`, `src/server/stakeholders.ts` (register) and `stakeholder-library.ts` (Org Admin CRUD), `src/components/wizard/stakeholders-step.tsx` and `src/components/stakeholders/power-interest-grid.tsx`, admin screen `/admin/library`.
- **The quadrant is always derived** with `quadrantFor(power, interest, org.quadrantThreshold)`: on save, on every read, in the grid. Never store or trust a quadrant from the AI or the client. "High" is at or above the threshold (default 4, Org Admin setting).
- **Register saves mirror `savePlan`**: ids in a payload are untrusted (existing ids must belong to this project, `new-` ids are created), linked users must be in the actor's org, `loadEditable` gates every write, every save is audited. Generation only ADDS roles that are missing; it never overwrites edits.
- **AI output is untrusted**: `stakeholdersFromAI` drops duplicates, ignores a `libraryRole` that is not in the library, uses the library's canonical name and external flag, and discards the model's quadrant. Stakeholder names are roles or groups, never invented people.
- **New capability schemas** go in `src/lib/ai/schema/`: the Gemini sanitizer tests discover them with a glob and cover them automatically. Add the capability to `tests/live/providers.live.test.ts` too (it must not pass while the capability fails), but do not run live tests unless asked.
- **Grid interaction**: pointer drag (dnd-kit, give every `DndContext` a stable `id`), arrow keys on a focused chip (focus is restored after the chip moves quadrant), and the register's quadrant select. Browser tests: `tests/e2e/stakeholders.spec.ts`.
- **E2E isolation**: tests that change org-wide settings must use their own throwaway organization (sign up in the test, delete in `afterAll`); the shared demo org's threshold must stay 4.

## 19. Phase 5 notes (scheduler, Steps 5-6, Gantt)

- **The scheduler is pure** (`src/lib/scheduler/`): no I/O, no AI, no `Date` in local time. Days are `YYYY-MM-DD` strings; the DB stores UTC midnight (`toISOString().slice(0, 10)` to read). Never convert a stored holiday through local time.
- **Why nothing can land on a weekend or holiday:** the scheduler works on a line of numbered WORKING days (`WorkAxis`) and only turns an index into a date at the end. Keep it that way; do not add date arithmetic on calendar days inside `schedule.ts`. Tests: `tests/unit/scheduler/no-weekend.test.ts` (oracle written independently of the engine; 500 random plans; all 13 templates).
- **Semantics worth knowing:** durations round UP to whole working days; milestones and gates take 0 days and are dated on the last working day before them; a link to a group constrains all its leaves; required length = critical path + buffer (buffer goes before gates, the rest at the end); `totalFloat` is measured against the project's own finish, `deadlineFloat` against the requested finish (negative = cannot make it).
- **Feasibility options are computed, not guessed**: every preview is a real re-schedule, every candidate a real activity or link. The server re-computes them before applying (`applyFeasibilityOption`) and accepts only change keys the engine proposed. Anything an AI later does here may only SELECT among engine candidates.
- **Gates**: each gate's approver is a stakeholder of THIS project (`Activity.approverStakeholderId`, cleared if the stakeholder is removed); suggestions come from `suggestApprover`.
- **Gantt**: use `GanttChart` (plain rows in, no library types out). `gantt-task-react` works on React 19.3 here; its quirks are listed in docs/PROGRESS.md section 1d. Since Phase 7 it also draws baseline and actual rows and a Today marker, and proposes drags (section 21).
- **Prompt**: `generate-wbs@3` asks for explicit delivery activities after Go-Live Approval ("Execute Day 1", ...); `ensureStandardItems` makes the closing items wait for them.
- **Saving**: `computeScheduleView` is read-only; `commitSchedule` writes planned/early/late dates, float and the critical flag, and never touches baseline fields.
- **Browser tests** seed plans straight into the database (`tests/e2e/schedule.spec.ts`); they must not change org-wide settings (the demo organization is shared).

## 20. Phase 6 notes (RACI, risks, communication plan, Step 7)

- **Layout:** pure logic in `src/lib/raci/`, `src/lib/risks/`, `src/lib/comms/` (`model.ts` rules + template/default, `from-ai.ts` untrusted AI output -> rows); capabilities in `src/lib/ai/capabilities/raci-risks-comms.ts` (`generateRACI`, `generateRisks`, `generateCommPlan`); one service file `src/server/governance.ts`; actions in `src/app/(app)/projects/governance-actions.ts`; UI in `src/components/{raci,risks,comms}/` and `src/components/wizard/review-step.tsx` (Step 7).
- **Same rules as the stakeholder register:** payload ids are untrusted and must belong to the project (foreign = missing = `ForbiddenError`), writes go through `loadEditable`, every save is audited, generation only ADDS what is missing unless `replace` is passed (the UI asks for confirmation). Each guard in `governance.ts` was mutation-checked.
- **The AI sees keys, not ids** ("a1", "s2", "w3") and never produces dates or scores. Results are repaired deterministically after validation (`completeRaci`, `risksFromAI`, `commsFromAI`), so what is saved always satisfies the invariants. Score = likelihood x impact is computed on save and on read, never stored from a client value.
- **RACI invariants:** exactly one Accountable and at least one Responsible per leaf activity and gate; one role per person per activity. **A gate's approver is its Accountable person**: the default RACI and `completeRaci` make it so (`alignGateAccountable`), `src/server/gate-raci.ts` brings an existing matrix in line whenever an approver is written (schedule save, `setGateApprover`, template apply), and a mismatch is the violation `APPROVER_NOT_ACCOUNTABLE` (a baseline blocker). Drafts may be saved with violations (they are returned and shown); the baseline refuses them (`validateRaci`, section 21).
- **The Project Manager is a RACI column**: `generateRaci` adds a "Project Manager" stakeholder (internal, power 4, interest 5, linked to the project owner) when none exists.
- **Meetings:** recurring meetings are dates computed on read by `meetingDates` with the project's work calendar (`loadSchedulingWindow` in `src/server/schedule.ts`); they always sit on working days. They are shown as a strip in the communication tab, not on the Gantt.
- **UI:** each Step 7 tab remounts on its own `key` after a generation (the chosen tab is kept), autosaves with `useAutosave`, and registers its `flush` with the container so "Save and go to dashboard" waits for pending saves.
- **E2E:** `tests/e2e/governance.spec.ts` seeds plans with `tests/helpers/seed-plan.ts`. The Playwright dev server runs with a high AI rate limit (see `playwright.config.ts`) because all tests share one demo user.

## 21. Phase 7 notes (baseline, tracking, re-planning, drag)

- **Layout:** pure logic in `src/lib/baseline/` (`readiness.ts`, `snapshot.ts`), `src/lib/progress/` (`rules.ts`, `metrics.ts`, `gantt-rows.ts`, `view-types.ts`) and `src/lib/scheduler/` (`forecast.ts`, `reschedule.ts`); services `src/server/baseline.ts` and `src/server/tracking.ts`; actions `src/app/(app)/projects/tracking-actions.ts`; UI in `src/components/tracking/`, `src/components/wizard/milestones-gates.tsx` and the `(workspace)` route group.
- **"Today" comes only from `todayDay()` in `src/lib/clock.ts`.** Pure functions take `today` as a parameter; services call `todayDay()` once. Tests use `fixToday()` / `resetClock()`; the Playwright server sets `APP_FIXED_TODAY=2027-04-12`. Never call `new Date()` for "today" in app code.
- **After a baseline, `loadEditable` blocks plan edits on purpose.** Tracking has its own permission path in `tracking.ts`: progress = `project:update_progress` (and the activity assigned to the actor unless they have `project:edit`), reschedule/assign = `project:edit`, baseline = `project:baseline`. Foreign and missing ids give the same `ForbiddenError`; every write is audited.
- **Baselines are written once.** `approveAndBaseline` (v1) and `rebaseline` (v N+1, needs a written reason) only ever INSERT a `Baseline` row; a DB trigger refuses UPDATE. The snapshot (`snapshotSchema`) holds dates, links, RACI, risks, meeting dates, calendar, contingency and any acknowledgement. `Activity.baselineStart/Finish` always mirror the latest version; the scheduler and `writePlanned` never write them.
- **Readiness** (`checkBaselineReadiness`): RACI violations, plan errors, gates without a saved approver, no schedule, scheduling conflicts and (re-baseline) unconfirmed re-plan changes are blockers and are listed. Only a missed finish can be acknowledged, with a written reason kept in the snapshot and audited. Do not add other acknowledgeable cases without asking.
- **The current schedule** is `computePlanSchedule` (`forecast.ts`): `fitToWindow` before a baseline; after it, the plan adjusted by progress facts (`applyProgress`: done work pinned to actuals, in-progress work = time spent + time left, unstarted work not before today) with the contingency FROZEN from the baseline snapshot. Started and done work uses `SchedActivity.ignoreLinks`. The stored `plannedStart/Finish` are the ACCEPTED plan; the forecast differs until the user accepts the re-plan.
- **Proposals, then confirm.** Re-plan (`confirmReplan`) and drag/constraint changes (`proposeScheduleChange` then `applyScheduleChange`) are proposed with a hash of the diff shown; apply recomputes on the server and refuses a stale hash. A drag cannot override a link: it comes back as `dependency_blocked` with `applicable: false`.
- **Gantt drags** go through `GanttChart`'s `onDrag`; the bar always snaps back and the new dates appear only after confirmation. The library only hears a mouse-up over its own drawing, so tests keep the pointer inside the chart. Bar class names in `tests/e2e/tracking.spec.ts` are the library's hashed ones (gantt-task-react 0.3.9).
- **Security tests**: `tests/integration/baseline-tracking.test.ts`. Each guard was mutation-checked once by hand (list in docs/PROGRESS.md section 1f).

## 22. Phase 7 follow-ups (change control, projects-list RAG)

- **Change control** lives in `src/lib/change/` (pure: `ops.ts` applies a request's operations to a plan, `impact.ts` compares two schedules) and `src/server/change-control.ts`. A request is only possible once a baseline exists; approval writes baseline version N+1 in one transaction through `recordBaseline` (`baseline.ts`), reason "Change request #n: title".
- **Who**: raise = `project:edit`. Decide = the user linked to the stakeholder named "Project Sponsor", or an Org Admin; the raiser can never decide their own request unless the org setting `allowChangeSelfApproval` is on, and then a written justification is required, saved and audited. Reject needs a written reason and is never allowed to the raiser (they withdraw). Do not loosen these without asking.
- **Approval re-runs the baseline readiness check on the changed plan.** Gate approvers and the RACI of added activities are filled from the deterministic defaults (`suggestApprover`, `completeRaci`); what remains wrong blocks approval and is listed. A missed finish needs a written acknowledgement.
- **Needs refresh**: approving a request flags every other pending request (`needsRefresh`); the raiser refreshes with one click. A request cannot be approved while flagged, and one whose recomputed impact no longer matches the stored one is flagged when someone tries. Added activities get real ids only at approval; the impact fingerprint (`impactFingerprint`) ignores those ids.
- **Decided requests are immutable** (trigger `change_request_no_update`); the app never deletes one.
- **Projects list RAG** comes from `loadProjectHealth` (`src/server/project-health.ts`), which uses the same `healthOf` / `trackedFromRows` (`src/lib/progress/health.ts`) as `loadTracking`. Change the dashboard's health numbers there, not in the page.
- Tests: `tests/unit/change/`, `tests/integration/change-control.test.ts`, `tests/integration/project-health.test.ts`, `tests/e2e/change-control.spec.ts`. Each guard was mutation-checked once by hand (list in docs/PROGRESS.md section 1g). Changing the self-approval setting in a browser test would change the shared demo organization: cover it in integration tests.
- **Stakeholders, RACI and gate approvers** are change-request operations too (`src/lib/change/governance.ts`, applied after the plan operations). Removing a stakeholder who approves a gate or is the only Accountable person on an activity is blocked unless the same request reassigns it; do not make the default RACI fill that gap. Changing who counts as "Project Sponsor" changes who can approve requests: it is flagged in the impact. `loadChangeControl` also reports a sponsor who cannot open the project (`sponsorWarning`), fixed by `addSponsorAsViewer`.

## 22b. Event timeline

- A project has an EARLIEST START (`Project.startDate`) and EVENT dates (`eventStartDate`/`eventFinishDate`). The finish is derived (`applyEvent` in `src/lib/scheduler/event.ts`), not typed, and is written to `Project.finishDate` and frozen by the first baseline. Legacy projects (finish date, no event) keep the old path.
- Delivery work after Go-Live carries `SchedActivity.eventPin`; `ScheduleOptions.ignoreEventPins` is used by `fitToWindow` pass 1 so the buffer is sized on the work. Gates held by the event get no buffer. The "extend" option moves the event (`moveEventToFit`).
- Tests: `tests/unit/scheduler/event.test.ts`, `tests/integration/event-timeline.test.ts`; details in docs/PROGRESS.md section 1i.

## 22c. Timeline rules and execution days

- **Timeline rules (follow-up).** `Project.eventFlexible` (default off) decides whether "Move the event later" is offered or applicable (`optionsFor` in `src/server/schedule.ts`: one rule for showing and applying). `Project.noFixedDate` schedules forward and calculates the finish. `latestSafeStart` (scheduler/event.ts) and `startEarlierChange` (scheduler/options.ts) are pure binary searches. Non-event project types (`isEventProjectType`) get one go-live / deadline date.
- **Execution days:** `Activity.eventDay` is a day NUMBER, owned by the server like `standardKey` (`savePlan` ignores a client's value unless `trustEventDays`). `syncExecutionActivities` (`src/lib/plan/execution.ts`) keeps one "Execute Day N" per event day; `applyEvent` pins each to its own calendar day via `fixedDay`, which the engine may date on a Friday, a Saturday or a holiday: the ONE exception to the working calendar (`no-weekend.test.ts` allows exactly it). Never date anything else off the calendar. A day the sync ADDS is one more of the plan's days: modelled on Execute Day 1 (owner role, links, words), placed right after the last execution day, and given Day 1's RACI row as it is (`fillRaciGaps`). The sync re-runs `ensureStandardItems`, which wires every gate to all the work before it again: the links it has just added are reduced again (`reduceTransitive(plan, { only })`), a link the plan already had is never removed.
- **A change request can move the event** (`SET_EVENT_DATES`, `src/lib/change/ops.ts`, handled in `evaluate`/`approveChangeRequest` in change-control.ts): execution days are added/removed in the same request, the finish is recomputed (not the frozen one), the new dates and finish are written with the new baseline. Details in docs/PROGRESS.md section 1j.

## 22d. Fixes after the demo review

- **Execution days are one consecutive block.** A model's "Execute Day N" is recognised (`adoptExecutionDays`) and no longer chained (`normalizeExecutionLinks`); with no event dates `deriveEvent` places them on consecutive calendar days (the one off-calendar exception, same as a fixed event). Never chain execution days by links.
- **Every export reports one finish, and shows the buffer** (`BufferView`, `src/lib/progress/buffer.ts`): the contingency carried at the end of the project is a visible line in every export. A new export must show it too; `tests/unit/exports/consistency.test.ts` compares all of them. **After a baseline the line leads with what was set aside and what is left** ("6 working days of contingency set aside, 4 left", `bufferLeftText`; `BufferView.leftDays` is null before a baseline): left = the smaller of what was set aside and `contingencySpare` (the days the remaining work can still slip; 0 for a fixed date once the event has begun). Never compute "left" anywhere else; the dashboard shows the same `bufferText` as the exports (docs/PROGRESS.md section 1at). **The line's total is the contingency the plan ASKED for, never "in front of the gates plus at the end"** (shared out over gates the days at the end are some of the lead-ins, and a reserve records only what is held: `contingencySetAside` in `fit.ts` reads a recorded buffer). It is `PlanSchedule.contingencyDays`, and **a baseline records it** (`snapshot.buffer.contingencyDays`, optional: older baselines are read by that rule); anything that builds a frozen buffer from a snapshot passes it on, and anything that writes a baseline keeps it. Setting a baseline must not change what a person is told: `tests/unit/scheduler/contingency-before-go-live.test.ts` checks it for the 13 built-in plans under both rules (docs/PROGRESS.md section 1au).
- **Standard items appear exactly once** (`tests/unit/plan/standard-once.test.ts`). Add an alias, not a second item, when a model words one differently; a gate-flagged artifact name maps to the gate.
- **Readiness has blockers and warnings** (`Readiness.warnings`). An event project needs event dates or "No fixed date" (`NO_EVENT_DATES`).
- **RACI default:** the Sponsor is Accountable only for gates and the charter (`isApprovalLevel`); `applyOwnerPolicy` runs after a model's matrix.
- **Plans from a model or a template are tidied** (`reduceTransitive`); plans a person edits are not. Change Control and Status Reporting run until the closure gate (`spanTo`).
- Details and the root cause of each: docs/PROGRESS.md section 1k.

## 22e. Late events, clean-up, exports folder

- **An execution day is a deadline as well as an earliest start** (`fixedDay` in the backward pass): negative float on the event days and what leads to them means the event is at risk. Never "fix" a late event by moving the pinned days; show it (`atRisk` rows, `preparationLateness`, RED via `eventAtRiskDays`) and offer the options. A project baselined late is RED until the forecast meets the requested finish.
- **`cleanUpStandardItems`** (`src/lib/plan/cleanup.ts`) is the repair for plans built before the matcher knew a wording; it uses the same `matchesStandardItem`. Add an alias for a new wording; the clean-up then fixes old plans too. `demoPlan()` is the seeded demo's plan and throws on a duplicate.
- **`/exports/`** is gitignored and left out of the type check (`exclude` in `tsconfig.json`: a scratch `.ts` file there once failed `next build`): write files you produce while reviewing a project there, not in a temp folder.
- Details: docs/PROGRESS.md section 1l.

## 23. Phase 8 notes (exports)

- **One model, pure writers.** `loadExportModel` (`src/server/exports.ts`) builds the plain `ExportModel` (`src/lib/exports/model.ts`) through the screens' own service functions, so access and tenant scoping are decided there; every writer in `src/lib/exports/` takes only the model. Add a format by adding a writer and a case in `createExport`; every export is audited (`Export`).
- **Text that goes into a CSV or an Excel cell MUST go through `safeText`** (`src/lib/exports/sanitize.ts`): it removes control characters and prefixes a value starting with `=`, `+`, `-`, `@`, a tab or a carriage return with a single quote. Headers too. Numbers and dates are written as numbers and dates. A new table in `tables.ts` gets this for free; a new writer must call it.
- **A schedule CSV ends with the contingency sentence** ("Contingency buffer: ..."; `ExportTable.flatFileRows`, written by the CSV writer only): it is the Timeline's sentence, so change the sentence in `bufferText`, not there.
- **File names** come only from `exportFileName`; never build one from user text by hand. The Content-Disposition comes from `contentDisposition`.
- **Change log**: PDF = approved requests only; Excel Change Log = all requests with a Status column (the audit copy). Keep it that way.
- **The status deck's AI part** (`statusSummary`) only PHRASES facts (`statusFacts`). Its text is rejected if it states a figure that is not a whole figure in the facts; "Decisions needed" is built from `decisionFacts` (facts), and a model's phrasing is used for a fact only if it keeps the fact's reference and numbers (`applyDecisionPhrasing`). If the AI is unavailable the deck is still produced from `templateStatusText`. Do not let the model add or remove decisions.
- **MS Project XML** follows MSPDI: weekday numbers 1 (Sunday) to 7 (Saturday), link types FF 0, FS 1, SF 2, SS 3, lag in tenths of a minute (1 working day = 4800), constraint type 4 = start no earlier than, Baseline 0 = the latest baseline. Dates always come from the scheduler, never from MS Project.
- **Arabic/RTL is not done** (Phase 10): the PDF and deck writers take a `dir`, labels are English and no Arabic font is bundled.
- Tests: `tests/unit/exports/`, `tests/integration/exports.test.ts`, `tests/e2e/exports.spec.ts`; helpers `tests/helpers/export-model.ts` (a realistic model without a database, plus the formula-injection payloads), `pdf-text.ts`, `pptx-text.ts`. The files are read back with real parsers (exceljs, csv-parse, fast-xml-parser, pdf.js, jszip). They have NOT been opened in Excel, PowerPoint, Adobe Reader or MS Project.

## 25. Clock and export rules (after the export review)

- **The fixed test clock is test-mode only.** `APP_FIXED_TODAY` works only with `APP_E2E=1` (set only by `playwright.config.ts`) or under Vitest, never in production; outside that it is ignored and a red banner shows (`strayFixedClock`). Never start a dev or production server with it. `fixToday`/`setClock` throw outside test mode.
- Excel WBS cells are text (`@`). A fixed-date event's Timeline has no "Requested finish" row. `BufferView.of` says what the contingency % is of. An export never carries Mock provider text (`statusSummary` falls back to the template). Re-plan drift in the decisions list is "Re-plan needs confirming". The charter's project manager is the owner's name. PDF RACI headers are never cut: long names use codes with a legend; pages are balanced. See docs/PROGRESS.md section 1p.

## 25b. Screen wording rules (after the screen review)

- **A fixed-date event never shows a requested finish on any screen.** Show the event dates (`targetText`) or the event sentences (`eventAtRiskText`, `contingencyShortText`, `fixedDateProblemText`); a new screen that compares a finish with a target must branch on the event like History, the change impact (`ChangeImpact.event`), the Gantt drag review and `detectConflicts` do.
- **Never print an enum value.** Use `labelOf(MAP, value)` from `src/lib/labels.ts`; a new Prisma enum needs a typed map there and an entry in `tests/unit/labels.test.ts`. Exports use `ExportMeta.statusLabel` for the project status.
- **An empty risk register says "Risk register is empty."** (`noRisksText`, `TrackingView.riskCount`); "No open risks" is only for a register whose risks are all closed.
- The "due soon" list is a rolling window named by `DUE_WINDOW_LABEL` ("Due in the next 7 days"); change `DUE_WINDOW_DAYS`, not a hard-coded number. Never write a raw `<script>` in JSX (use `next/script`) (React 19 logs a console error = dev overlay "1 Issue"): the theme script is a `next/script` in the root layout (`src/lib/theme.ts`), guarded by `tests/unit/theme.test.ts`. Dev only: `allowedDevOrigins` in `next.config.ts` lets the app be opened as `127.0.0.1`. See docs/PROGRESS.md section 1q.

## 25c. Event-relative work, risks, owner roles, level of effort

- **"As late as possible" before the event** is `PlanActivity.finishBeforeEvent` (a plan decision, saved by `savePlan`; templates set it with `{ justInTime: true }`). The scheduler treats it like an event pin (`SchedActivity.finishBefore`, set by `applyEvent`, ignored by `ignoreEventPins`), so the preparation count and the contingency never change; gates downstream of such work get no contingency lead-in. A new template task that belongs just before the event or go-live gets the flag.
- **A level-of-effort activity (Change Control, Status Reporting; `isLevelOfEffort`) never constrains its predecessors** in the backward pass and is never critical; keep it that way.
- **Built-in risks:** universal risks once at project level (`workstreamId: null`), titles unique in a project (`dedupeRisksByTitle`), owner = the workstream's owner role (`workstreamOwnerRoles`), the Project Manager last; lists of top risks use `topOpenRisks`.
- **Owner roles are matched by function** (`sameRole` in `src/lib/stakeholders/roles.ts`), in "add missing owner roles" and in the default RACI; a role added gets `profileForOwnerRole`. The default RACI also consults the functions a topic touches (`TOPIC_INTEREST`). Details: docs/PROGRESS.md section 1r.
- **Regexes written through `node -e` or a shell lose backslashes (`\b` becomes a backspace character):** write them with the editor tool.

## 25d. Test-only switches

- A switch that exists only for tests (`APP_FIXED_TODAY`, `AI_DEFAULT_PROVIDER=none`) takes effect only when `isTestMode()` (`src/lib/test-mode.ts`: Vitest or `APP_E2E=1`, never in production), and is REFUSED loudly outside it: an error on first use, plus a red banner in the app layout. `AI_DEFAULT_PROVIDER=none` gives the built-in templates in tests without touching `NODE_ENV`. `AIConfigError` must never be caught and turned into a template or a generic message (`runCapability`, `deckSummary` and the generation route let it through). Details: docs/PROGRESS.md section 1s.

## 25e. Owner roles, RACI "A/R", communication audience, tear-down

- **Owner role text must be a register name.** `alignOwnerRoles` (`src/server/owner-roles.ts`) renames activity and risk owner roles to the register entry that is the same function (`registerNameFor`, `sameRole`); call it after anything that changes the register or generates risks. A new generator that writes an owner role must be covered by `tests/integration/owner-roles.test.ts` (every owner role of every project type is a stakeholder).
- **RACI has five roles.** `ACCOUNTABLE_RESPONSIBLE` ("A/R") is one person who does the work and answers for it. Never compare `role === "ACCOUNTABLE"` or `"RESPONSIBLE"` in rules: use `isAccountableRole` / `isResponsibleRole`. Default rules: the PM's documents (`isPmDocument`) are A/R for the PM; Execute Day N has its own pattern; gates keep their approver as A.
- **The Project Manager is never an audience of the communication plan** (`isProjectManagerName`).
- **`heldToLastEventDay`** pins an activity to the event's last day like an execution day (`applyEvent`); weekend tests allow "pinned event-day activities" only. Details: docs/PROGRESS.md section 1t.

## 25f. Rules from the test pass of the running application (slices B and B2)

- **A workspace tab has no `<h1>` and no "All projects" link of its own**: the workspace layout has both (`tests/unit/screens-test-pass.test.tsx` reads every tab).
- **A provider select uses `providerOptions`**, never a database value with its underscores swapped (`tests/unit/labels.test.ts` reads every page and component).
- **A server action answers every outcome**: a refusal it catches goes back as a sentence (`?error=` / `{ ok: false }`), a success says so; never `return;` on a refusal, never rethrow a validation error to the page. A form's own sentences live next to its schema (`USER_FORM_PROBLEMS`) and are in `screen-sentences.ts` with their Arabic.
- **What a person cannot do is not what they are told to do** (the re-plan panel's wording follows `canEdit`); **a decided request's words are in the past tense** (`ImpactView`'s `decision`).
- **Where the preparation count starts** is `preparationCountedFrom` (the earliest start until it has passed, then today); never print "today" beside figures counted from the start.
- **A communication item for a stakeholder takes the register's name** (`commsFromAI`). Details: docs/PROGRESS.md section 1aw.
- **Work is given only to people who can report on it** (`canTakeWork`, `workTakers` in `tracking.ts`, for the list and the server check alike); never a Viewer.
- **A tab's "(N to fix)" counts what the tab lists**, from the same function (`gatesTabToFix`).
- **A removal asks first** (`ConfirmSubmit`) **and the server action checks `isConfirmed`** (`src/lib/confirm.ts`). **Never put a `name`/`value` on a button that carries a server action**: React replaces its name with the action's id, so the value is never sent; send it in a hidden field.
- **A failed provider test is `failureSentence(err)`** (what failed, what to check, then the provider's words as received); no code word in front.
- **Browser tests leave the demo organization as they found it.** The global setup `tests/helpers/demo-guard.ts` snapshots it before the run and fails the run on any difference (projects, templates and their uses, people and languages, settings, library, calendars, AI configuration). A test whose work leaves a trace there (a use of a template, a setting) works in an organization of its own. Details: docs/PROGRESS.md section 1ax.

## 24. Fixed-date feasibility (event projects)

- With fixed event dates there is **no finish target**: the finish is calculated. The derived "requested finish" (F*) is internal only; never show or compare against it (`requestedFinish` is null in tracking/exports for such projects).
- Two cases, always worded by `src/lib/progress/feasibility-text.ts`: preparation late = RED "Event at risk: ..." (needs a written reason to baseline); preparation in time but contingency short = AMBER "Ready in time with N working days to spare, but the contingency needs M. Short by K." (warning `CONTINGENCY_SHORT`, baselines freely). The numbers come from `Feasibility` (`bareFits`, `preparationLateDays`, `contingencyShortDays`, `spareDays`), computed from a no-contingency `bare` schedule.
- **"Needed vs available" for a fixed event is the PREPARATION only** (`Feasibility.preparation`, section 1n of docs/PROGRESS.md): working days up to Go-Live Approval (with and without contingency) vs the working days before Event Day 1. `fits`, spare, short and late are derived from those three numbers; never quote `requiredDays`/`windowDays` for a fixed event. Words: `preparationCountText` + `PREPARATION_COUNT_EXPLAINED`, the same on Step 5, Step 6, the dashboard and every export.
- **Contingency of a fixed event = buffer % of the preparation critical path** (up to Go-Live Approval, `preparationLength`), not of the whole plan; other types and "no fixed date" (`noPreparationCount`) keep the whole-plan rule; a baselined project's buffer is frozen. GREEN wording is `readyInTimeText` ("Ready in time: N working days spare, M after contingency."), included in `preparationCountText`.
- **Where the contingency sits (docs/PROGRESS.md section 1as).** A project made since 19 Nov 2026 (`Project.contingencyBeforeGoLive`, true by default; the migration left every earlier project false; only the choice on Step 5 switches it, through `saveTimeline`, so before the first baseline only, and the audit row carries the rule before and after) with a fixed date holds the WHOLE contingency in front of Go-Live Approval: `prepare` marks that gate `holdsContingency`, `fitToWindow` gives it the whole lead-in, and the scheduler treats that lead-in as a reserve in front of everything the event holds (the gate and `finishBefore` work): links into that block from outside carry it, links inside it do not. **The reserve gives way to the event:** it never moves an event day or the work done just before it; when the room is used up less is held (`ScheduleResult.reserve`), and only a late preparation makes the event late. Do not turn it back into a fixed wait (the forecast would slip as soon as contingency is used). An earlier project shares it out in front of the gates as before. **The figures (needed, available, spare, short, late, fits, finish) must stay identical under both rules** (`tests/unit/scheduler/contingency-before-go-live.test.ts` compares them for all 13 built-in plans), and a gate with no lead-in on it must change nothing (that is what keeps old baselines exactly as they were). `BufferView.heldBefore` words it ("all of it before Go-Live Approval") only when the numbers shown say so.
- `ScheduleView.latestSafeStart` is `{withoutContingency, withContingency}`.
- Built-in templates keep delivery and post-delivery work after Go-Live Approval (`GO_LIVE_RULES`, test `templates-go-live.test.ts`).

## 26. Phase 9 notes (template library)

- **A template is structure only** (`src/lib/templates/`). `schema.ts` is the strict Zod format (`schemaVersion` 1, every object `strictObject`, rows refer to each other by template-local `key`, never by database id; no field can hold a date; free text is refused if it holds an e-mail address; counts and sizes are capped). `parseTemplateContent` / `parseTemplateFile` check the VERSION first (a newer file gets "Unsupported template version N") and are used on save, on read and on import.
- **`buildTemplateContent` is a whitelist** (`copy.ts`): every field is written by name, nothing is spread, and the result goes through the strict schema. `TemplateSource` is deliberately wider than a template (it carries linked users and e-mails) so the rules visibly drop them. Dates (not even "start no earlier than"), assignees, progress, baselines, change requests, audit history and intake answers are not in the source at all. A stakeholder tied to a user or with an e-mail is a PERSON: it is described by its role title, and its name (whole, or a single word of it that is not also a role word) is replaced in every free-text field by that role; `peopleNames` (owner, assignees, team) become "[name removed]". E-mail addresses are removed BEFORE names (a name inside an address must not be picked out of it).
- **`instantiateTemplate` makes every id fresh** (`new-...`), re-validates the content, adds missing PMBOK standard items, derives WBS codes and re-links gate approvers by ROLE name (no match: left empty, so baseline readiness flags it). Dates are never computed there: the scheduler does that for the new calendar and event dates; Execute Day N, tear-down and "as late as possible" re-pin through `applyEvent` and `syncExecutionActivities`.
- Built-in templates stay in code (`src/lib/plan/templates/`, also the no-AI fallback); `builtInContent(plan)` gives their template content. The `Template` table holds the PM's and the organization's templates (`structure` = the whole content; `TemplateUse` counts uses). `Template` and `TemplateUse` are tenant-scoped in `forOrg`.
- **Library server** (`src/server/templates.ts`, take an `Actor`): `listTemplates`, `getTemplate`, `loadTemplateContent`, `saveProjectAsTemplate`, `renameTemplate`, `setTemplatePublished`, `setTemplateArchived`, `duplicateTemplate`. A ref is a template id or `builtin:<PROJECT_TYPE>`. Needs `template:use` (PM, Org Admin); publishing needs `org:manage_templates` (Org Admin only, the owner cannot publish). Private by default; a PM sees built-ins, their own and shared ones; an Org Admin sees every template of the organization. A shared template is USED directly and EDITED only through a private copy (`duplicateTemplate`) by its owner or an Org Admin; a copy of a built-in notes `sourceBuiltIn` and never follows later built-in changes. Foreign, missing and invisible templates are the same `ForbiddenError`. Stored content is validated on write AND on read (a broken row is `invalid` in the list and refused on use). Audit rows hold metadata only (name, visibility, counts, `via`), never content. `TemplateUse` rows count uses per organization.
- **JSON export/import** (`exportTemplate`, `importTemplate`; route `GET /api/templates/<ref>/export`): the file is `{format: "pmo-planner-template", name, description, projectType, content}` and is read by the SAME strict schema it is written with (`parseTemplateFile`, version first). Import checks the size (`TEMPLATE_LIMITS.fileBytes`, 1 MB) BEFORE parsing, accepts nothing but those fields (an owner, organization, visibility or id in a file is refused), always creates a PRIVATE template of the importer with a server-made id, and replaces the file's keys by canonical ones (`rekeyTemplate`). Export follows the library visibility rules and is audited (`TemplateExport`).
- **Library UI** (`/templates`, `/templates/[ref]`; `src/app/(app)/templates/`, `src/components/templates/`): plain server components with server-action forms (like the stakeholder library): list in four groups (mine, shared, other members' private ones for an Org Admin, built-in) with a filter by project type and "Show archived", preview, rename, duplicate, archive/restore, share/make private (Org Admin), export link, import form. Buttons follow what the server allows (`canManage`, `canPublish`), the server enforces it again. Every action returns to a path given by `safeBackPath` (never an absolute URL). "Save as template" is on every project page (`SaveAsTemplate` in the workspace layout); its answer (`?saved=` / `?error=`) is shown by the project's dashboard page, which is where it returns to (what is said AFTER a save is `SAVED_TEMPLATE_REMINDER`, never the form's "before you save" warning). A page file must export only the page: shared pieces (`CountsLine`) live in `components/templates/`. Browser tests: `tests/e2e/templates.spec.ts` (seed with `seedPlan(prisma, id, { eventFlags: true })` to get event days).
- **Start from template** (`src/server/template-apply.ts`, `createProjectFromTemplate` / `applyTemplateToProject`; UI `components/wizard/template-picker.tsx` on Step 1, `/projects/new?template=<ref>`): the project is created from the intake form, then filled from the template: plan (`replacePlanWith` now returns the database ids), stakeholder roles (only the Project Manager role is linked, to the person starting the project), gate approvers re-linked by role name (no match: empty, readiness flags the gate), RACI (the template's, then `fillRaciGaps`: the deterministic `completeRaci` for work the template does not cover), risks, communication plan. It writes no date: Step 5's `saveTimeline` re-pins Execute Days, tear-down and "as late as possible" work and adds or removes Execute Day activities for the new event length. `wizardStep` becomes 3. Any failure removes the half-made project. The template is looked at (`loadTemplateContent`: `template:use`, visibility, not archived) before anything is created; applying needs `loadEditable` (a baselined project is refused).
- **AI tailoring** (`TAILOR_TEMPLATE`, `src/lib/ai/capabilities/templates.ts`, schema `schema/templates.ts`, prompt `prompts/templates.ts`, pure rules `src/lib/templates/tailor.ts`): the model returns CHANGES to a template by its keys (rename, durations, remove, add), never a plan, and the answer has no field for a date, a person or a link type. `applyTailoring` refuses what the system owns (standard items, gates, milestones, event days, set-up, readiness review, tear-down), puts durations in order, reconnects links when work is removed, gives added work a template role (else the Project Manager), and validates the result with the strict template schema (a failure is re-prompted). Mock fixture adds one activity; with no provider the template is used as it is; `AIConfigError` is never swallowed (boundary test in `config-error-boundaries.test.ts`).
- **A longer or shorter event than the template's** (Step 5 adds or removes "Execute Day N"): a plan from a template already has a RACI, so `saveTimelineAction` calls `repairRaciAfterEventChange` (`governance.ts`): only an activity with NO RACI cell at all is filled (the deterministic defaults), existing cells are never touched. A project with no RACI yet is left alone (Step 7 makes it). Found with the real "test run 5" template: a 3-day event from a 2-day template had two RACI violations on the new day.

## 27. Phase 10 notes

- **Work cannot begin in the past.** `effectiveStart` (`src/lib/scheduler/effective-start.ts`) is used once, in `prepare`: before the first baseline an earliest start that has passed is today. After it the start stays and `countFrom` (today) makes the preparation figures what is LEFT (`preparationDays`). Never subtract or clamp anywhere else; Step 5 mirrors it in the browser with `initial.today`. "Start earlier" never goes back before today (`earliestPossibleStart`). Details: docs/PROGRESS.md section 1aa.
- **RAG:** the SPI needs `MIN_PV_FOR_SPI` working days of planned value, never decides the state of a fixed-date event, and cannot make a project RED while its forecast is on the baseline. Do not add a RED reason that ignores these.
- **Browser tests:** the fixed clock is Mon 12 Apr 2027. A planning fixture must start after it. For "behind schedule" scenarios use `backdate(prisma, projectId, weeks * 7)` (`tests/helpers/backdate.ts`) after baselining through the page.
- **Browser tests run on a compiled build in CI** (`npm run ci` -> `npm run test:e2e:build`, then `npm run test:prod-smoke`); `npm run test:e2e` uses `next dev`. Never start a test server by hand: use Playwright's `webServer` or `scripts/e2e-server.mjs`, which blank every provider variable (a real key in `.env` must never be used by a test; the list is `tests/helpers/provider-env-vars.json`).
- **"Production" is decided in one place** (`decideProduction`, `src/lib/test-mode.ts`): the test-only switches and the Mock AI provider are refused in production. A production build cannot be made test-capable by an environment variable; only a build made with `PMO_E2E_BUILD=1` run with a non-production runtime `NODE_ENV` and `APP_E2E=1` can. `tests/prod/prod-smoke.spec.ts` proves a normal build refuses them. Do not read `NODE_ENV` directly anywhere else for this.
- **A browser test names what it creates with `uniqueTag()`** (`tests/helpers/unique-tag.ts`), never with the time alone: two workers can load a spec file in the same millisecond, and a clean-up by name then removes the other worker's fixtures (the cause of the rare "waiting for React to hydrate" failure, docs/PROGRESS.md section 1av; `tests/unit/e2e-tags.test.ts` guards it). When that wait fails, read the page it prints: it is usually not the page the test expected.
- **A browser test waits for the RESULT, not for something that is already on the page** (the empty RACI grid is visible before a generation ends), and for hydration before a click (`hydrated`). Per-test timings: `npm run e2e:timings`; the full flow: `exports/full-flow-timing.json`.

## 29. Accessibility rules (Phase 10)

- **`tests/e2e/a11y.spec.ts` runs axe on every screen in light and dark;** a new page or screen is added to its list. Every form control has an accessible name (a visible label or `aria-label`); text colours need a `dark:` variant that passes contrast. `tests/e2e/keyboard.spec.ts` covers keyboard paths and 320 px reflow.
- **Anything inside the Gantt chart that must be pressed by keyboard** is a real `<button>` that stops propagation of Enter and Space (the library's wrapper `preventDefault()`s every key). **A component type passed to a library (`TaskListTable`) must be made once**, never from an inline prop, or React remounts it and focus is lost.
- Details and the reasons: docs/PROGRESS.md section 1ad.

## 30. Performance rules (Phase 10)

- **Never write a plan or a schedule one row at a time inside a transaction.** Use the bulk helpers: `writePlanned` (`src/server/schedule-write.ts`) for dates and `bulkUpdateActivities` / `bulkSetParents` (`src/server/plan-write.ts`, scoped to the project) for the plan. Budgets for 1,000 activities (schedule under 1 s, Step 6 save under 5 s) are tests: `tests/unit/scheduler/performance.test.ts`, `tests/integration/performance.test.ts`. A new column on `Activity` that `savePlan` writes must be added to the bulk update AND the create. Details: docs/PROGRESS.md section 1ae.
- **The WBS editor must stay fast at 1,000 rows** (`tests/e2e/large-plan.spec.ts`, budgets in the test): per-row work that needs the whole plan (the activity index, the predecessor candidates) belongs in `Details`, which only the open row mounts; handlers passed to `Row` stay stable (`useCallback`); `renumber` keeps unchanged activities as the same object. Section 1af.

## 31. Languages (Phase 10)

- **No language in the URL.** The language is `User.locale` (null = not chosen), then the cookie `pmo_locale`, then `Organization.defaultLocale`, then English (`chooseLocale`, `src/i18n/`); `<html lang dir>` come from it in the root layout. English and Arabic only; Arabic is RIGHT TO LEFT. Digits are always 0-9 and dates Gregorian: use `intlTag(locale)` (it is what next-intl is given), never a hard-coded "en-GB" on a translated screen.
- **Text goes in `messages/en.json` and `messages/ar.json`** (same keys and parameters, checked by `tests/unit/i18n`; the Arabic file says "needs native review"). Database enum words: `enumLabel(t, group, value)` (the `enums` group mirrors `src/lib/labels.ts`; a new enum value needs both). **A screen that is translated is added to `eslint.i18n-files.mjs`**, where hard-coded text and physical `ml-/mr-/pl-/pr-/left-/right-/text-left/text-right` classes are lint errors; use `ms-/me-/ps-/pe-/start-/end-/text-start/text-end`.
- **Forms cannot be nested** (the language switch is its own form, outside the sign-out form). The Gantt is a left-to-right figure in Arabic too (the library's `rtl` mode draws nothing): docs/PROGRESS.md section 1ag. Exports are still English until slice 8.
- **Rules learned converting the wizard (slice 7c, docs/PROGRESS.md section 1am):**
  - `useLocale()` / `getLocale()` return the formatter TAG (`ar-u-nu-latn-ca-gregory`), not "ar": use `localeOfTag(tag)` for the language. The English tag is `en-GB-...` so English dates stay day-before-month (a unit test compares it with `en-GB`).
  - A sentence is a whole message: never glue it from translated nouns (an "event" and a "go-live" wording are two messages); counts are ICU plurals with the Arabic shapes; bold is `t.rich(key, { b })`. In English a plural branch starts with `#` (the parameter test reads `{name`).
  - `tests/unit/i18n/messages-format.test.ts` formats every message of both languages; a message that cannot be formatted shows its KEY on the screen.
  - Words and sentences that `src/lib` builds through the export labeller are not copied into the messages: a screen calls the same function with `useLabeller()` (`src/i18n/labeller.ts`). Risk words and communication frequencies go through it too (`L(CATEGORY_LABELS[x])`).
  - English messages that mirror a constant or a rule's own sentence are compared with it in `tests/unit/i18n/i18n.test.ts` (enum groups, process groups, RACI violations, Gantt marker names): add the pair there when you add such a message.
  - A callback that must stay the same function between renders reads its words from a ref (`use-generate.ts`); the WBS editor makes a row's words once (`useRowText`) for all rows.
  - In Arabic the power / interest grid mirrors and so do its Left / Right arrow keys.
    - The browser check for a converted screen is in `tests/e2e/arabic.spec.ts` (its own throwaway user: never switch the shared demo users to Arabic, the English tests sign in as them).
- **Slice 7d (workspace, change control, templates, admin; docs/PROGRESS.md section 1an):**
  - What the readiness check says in another language is `blockerText` / `warningText` (`src/lib/baseline/readiness-text.ts`, pure, used by screens and exports); the reasons of a status are `ragReasonsIn(metrics, L)`; a stored change line is `changeLine(line, L)`; `targetText` takes the labeller. Use these on a screen, never the raw `message`.
  - A component that takes words from the messages is unit-tested with `renderIn(locale, element)` (`tests/helpers/intl.tsx`).
  - Before axe on a page, wait with `themeSettled(page)` (`tests/helpers/e2e-ready.ts`): on a cold load the dark class arrives just after the first paint and buttons fade for 150 ms.
  - **Slice 7e (docs/PROGRESS.md section 1ao): a sentence written by a service or a pure rule is shown through `screenText(text, L)`** (`src/lib/screen-text.ts`; `screenTextParts` for a line of several). It knows fixed sentences (`FIXED_SENTENCES`), plan-validation reasons and the shapes with names or figures (`TEMPLATES` + a rule each), and returns anything else unchanged. **A rule or service that words a sentence differently, or a new one, needs its shape there and its Arabic in `labels-ar.ts`**: `tests/unit/i18n/screen-text.test.ts` makes the real sentences and fails until it does. `buildGanttRows` takes the labeller. Never show a server-made `message`, `error`, `label` or `reason` raw on a translated screen.
  - **Slice 7f (docs/PROGRESS.md section 1ap): what the server answers with is said again at its three ways out.** A server action returns its answer through `answerForReader` / `forReader` (`src/server/reader-language.ts`; in an actions file `plainError` builds the answer and `toError` says it again); a page that shows `?saved=` / `?error=` renders `{await forReader(sp.error)}`; the generation route sends each line through `screenLine`. **A new sentence that is thrown, flashed, streamed as progress or given as a form message goes in `src/lib/screen-sentences.ts` with its Arabic in `labels-ar.ts`**: `tests/unit/i18n/action-sentences.test.ts` reads the source and fails until it does. A unit test that calls a route or an action directly mocks `@/i18n/request` (there is no request to read the language from).
  - **Slice A (docs/PROGRESS.md section 1av): notes, the validation library, the AI layer.** A note a rule writes for a person (a list called `repairs`, `notes` or `merged`) is drawn through `screenNotes`; a new note needs its shape in `REPAIR_SHAPES` (or `REPAIR_SENTENCES`) and its Arabic, and `tests/unit/i18n/generated-sentences.test.ts` reads the rule files and fails until it has both. The validation library's default messages are read back by `src/lib/validation-text.ts`, shape by shape of the INSTALLED library's English locale: after an upgrade of zod that test says what changed. **A provider's own words are never translated or cut** (`PROVIDER_FAILURES` says only the kind of failure in front of them). **A server action that catches a validation error answers with `issues[0].message`, never `e.message`** (that is the whole list as JSON).

## 32. Export languages (Phase 10)

- **English is the default and must not change.** An export takes `lang` (`en` | `ar`); every fixed word goes through the labeller `L("English text")` (`src/lib/exports/lang.ts`), whose Arabic is in `labels-ar.ts` (drafted, needs native review). A new word in a writer needs an Arabic entry (`tests/unit/exports/arabic.test.ts` fails otherwise, and for an unused entry). Numbers, dates and Yes/No cells are the same in both languages (the test compares them).
- **The PDF imports no React context or hooks** (the module is built for server components): the language is a closure variable of `buildDocument`. Arabic letters are joined by `reshapeArabic` before they reach the PDF library; look at a rendered page after any change there (`exports/render.mjs`-style: pdf.js + @napi-rs/canvas), because text extraction does not show the damage. The Arabic font is in `assets/fonts/noto-sans-arabic` (OFL); everything that is not Arabic stays in built-in Helvetica (a custom Latin font made the export 30x slower). **The bundled WOFF files are unpacked once (`woffToSfnt`, `fonts.ts`) and the PDF library is given the plain font:** given a WOFF it unpacks every table again for every document with a slow JavaScript decompressor (it was more than half the time of an Arabic PDF). Never register a `.woff` by path; `tests/unit/exports/woff.test.ts` checks the unpacked font against the checksums the file declares.
- **Every sentence the application writes goes through the labeller too, as a template with named values** (`L("... {n} ...", { n })`), never by concatenating English: the preparation count and contingency (`src/lib/progress/feasibility-text.ts`, `buffer.ts`), the RAG reasons (`ragStatus(input, L)`; the tracking view carries `metrics.ragInput` so an Arabic model rebuilds them), the decisions (`decisionFacts(input, L)`), the deck's summary and next steps (`templateStatusText(facts, L)`), and the lines of a change request (stored in English when raised; `src/lib/exports/change-lines.ts` reads each kind back and writes it in the export's language). A count is `countOf(L, n, "working day")` (Arabic shapes in `UNITS_AR`: one and two are words, "يوم عمل واحد", "يوما عمل", then "3 أيام عمل", "11 يوم عمل"; tests read the words back as 1 and 2 with `arabicFigures`). `loadExportModel(actor, id, lang)` builds the model in the language. Only text typed by people or taken from the built-in plans and templates stays as written. A new sentence needs its Arabic entry; `tests/unit/exports/sentences-ar.test.ts` and `change-lines.test.ts` check figures and leftover English, `tests/integration/export-real-project.test.ts` checks every file of a real project (Latin words left once authored text is removed). An Arabic deck is never worded by the AI.
- **The PDF library must not re-shape Arabic:** its "ccmp" step splits the hamza-bearing forms (أ إ ئ ؤ) into a letter plus a mark and the letter was lost or wrong in the text layer and on the page. Arabic runs carry `fontFeatureSettings: ARABIC_FEATURES` (`fonts.ts`); marks (tanween, shadda) are kept and positioned by the font. The left-to-right mark that keeps a date's hyphens in order is the last character of the ARABIC run before the date (Helvetica has no glyph for it: it showed as "(cid:14)"). `tests/unit/exports/pdf-arabic.test.ts` reads the PDF back with pdf.js: every Arabic word of every label used must be there letter for letter (NFKC), no glyph may be missing (`missingGlyphCount`), dates stay whole, the number of "and N more" is there. Look at a rendered page after any change to this. The text layer is in DISPLAY order (one piece per font, left to right), so a line that mixes Arabic and Latin must be put back in reading order to be compared: use `lineReadings` (tests/helpers/pdf-text.ts), which gives each line read both ways; nothing is missing when a naive reader shows "أخرى 3 و" for "و3 أخرى".
- **Samples and consistency come from a REAL project** (`tests/helpers/real-sample.ts`: only the application's services, on the fixed clock; `npm run samples:exports`). Never write a hand-made export model for a sample (the first samples had a requested finish for an event and an SPI-driven amber that the services never produce). `tests/integration/export-real-project.test.ts`: figures equal the scheduler's, Execute Day N on the event days, no actual date after the export date, the overdue count, the finish shift, who decided a withdrawn request, no requested finish for an event, Excel WBS cells are text (also `excel-wbs-text.test.ts`).
- Remaining limits (Gantt snapshot left to right; wording needs native review): docs/PROGRESS.md sections 1ai and 1ak.

## 33. Housekeeping and procedures (Phase 10)

- **Template history:** a template's content is replaced only through `replaceContent` (`src/server/templates.ts`), which keeps the old content as an append-only `TemplateVersion` first; do not update `Template.structure` anywhere else. **Demo data:** `npm run demo:data` (dry run by default; never production, never a remote database without `--allow-remote`; `src/lib/demo/data.ts`). **Guides for people:** `docs/USER-GUIDE.md` (project managers) and `docs/ADMIN-GUIDE.md` (Org Admins, deployment, backups, environment variables, upgrading); keep them accurate when a screen or a rule they describe changes (section 1ay). **Procedures written for a person:** `docs/DOCKER-VERIFY.md` (script never run: no Docker here), `docs/LIVE-PROVIDER-TESTS.md`, `docs/EXPORT-CHECKLIST.md`; `tests/unit/ops-docs.test.ts` keeps them in step with the files they name. Details: docs/PROGRESS.md section 1aj.

## 28. Sign-in rate limit and lockout (Phase 10)

- **One choke point:** `authorizeCredentials` (`src/server/sign-in.ts`), called by Auth.js's `authorize`, so the login form and a direct POST to the credentials endpoint are both covered. It refuses BEFORE the password is looked at and records the outcome after. A refused attempt is not recorded (trying again does not extend the wait). SSO sign-ins do not use passwords and are not counted.
- **Rules** (`src/lib/auth/login-throttle.ts`, pure): 5 failed passwords for an email within 15 minutes lock that email until 15 minutes after the newest failure (a success clears the failures); 30 failures from one address (any accounts) block that address for 15 minutes (a success does not clear it; the address comes from `x-forwarded-for`, so it is best effort and the ACCOUNT rule is what protects accounts). The key is the email AS TYPED, known or not, so a lockout looks identical for a name nobody has. Attempts stamped up to 5 s ahead of "now" still count (`CLOCK_SKEW_MS`): the database stamps them, this process reads the clock. A wait is never longer than the lock.
- **Storage:** table `LoginAttempt` (no organization: it exists before anyone is signed in), kept 24 hours. **Admin:** `unlockAccount` (Org Admin, a user of their own organization only, foreign and missing the same `ForbiddenError`, audited as `AccountUnlock`); the users page shows "Locked after too many failed attempts" and an Unlock button. An attacker can keep an account locked by failing five times every 15 minutes: that is the trade-off of any lockout, and the Org Admin can unlock.
- **The error:** a refused attempt throws `LoginLockedSignin` (auth.ts) whose Auth.js `code` is `locked_<seconds>`; the login action turns it into "Too many failed sign-in attempts. Try again in N minutes." (`lockedCode` / `waitFromCode`, one pair of functions); every other failure says "Invalid email or password". **A regex written through the shell lost its backslash here (`(\d+)` became `(d+)`): write regexes with the editor tool, and keep them in a pure function with a unit test.**
