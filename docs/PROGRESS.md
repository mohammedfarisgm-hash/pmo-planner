# PMO Planner: Progress Log

Status: Phases 0 to 4 are complete, plus a pre-Phase-4 hardening pass (section 1a) and the real-provider fixes (section 1b). Phase 5 (scheduling engine, calendar, Steps 5-6, Gantt) is next and has not been started.
For architecture and conventions read `CLAUDE.md`; the functional spec is `docs/SPEC.md` (verbatim copy of the original brief); this file is the project history, open issues and next steps.

## 1. Summary

| Phase | Commit | Scope | Status |
|---|---|---|---|
| 0 | `0e0b8d5` | Scaffolding, Docker, Prisma schema, lint/format, CI script | Done |
| 1 | `1fbdb20` | Auth, RBAC, tenant isolation, audit log, seed | Done |
| 2 | `16bb6fc` | Provider-agnostic AI layer, orchestrator, Admin AI settings | Done |
| 3 | `a22d66e` | Wizard Steps 1-3, WBS editor, 13 templates, PMBOK enforcement | Done |
| 4 | see git log | Stakeholder library screen, AI stakeholder suggestions, power/interest grid, wizard Step 4 | Done (section 1c) |
| 5-10 | n/a | Scheduler/Gantt, RACI/risks, baseline/tracking, exports, templates, i18n/E2E | Not started |

Phase 2 was amended after its first commit (to remove a stray `.dev.log`), so its hash is `16bb6fc`, not the `e73ad5c` quoted earlier in chat. The Phase 1 commit still contains that `.dev.log` in history; harmless, `*.log` is now gitignored.

**Test status after the hardening pass** (full `npm run ci`, all green, run on this machine):
- 465 unit tests passed, 2 skipped (15 files)
- 115 integration tests passed against a real PostgreSQL (6 files)
- 16 Playwright tests passed in real Chromium (run twice in a row to check stability)
- `npm run test:live` (not part of ci): last run (before Phase 4) 6 tests passed against real Gemini. A stakeholder-schema live test was added in Phase 4 and has **not been run** (no live AI calls were made in Phase 4, as instructed).
- typecheck, ESLint, Prettier, the hardcoded-model guard and `prisma validate` and `next build` all pass

Tests added per phase: Phase 1 = 21 unit + 18 integration; Phase 2 = 112 unit (+2 skipped) + 20 integration; Phase 3 = 169 unit + 26 integration + 2 E2E. The smoke test is from Phase 0. The hardening pass added 11 unit, 26 integration and 5 E2E tests.

## 1a. Pre-Phase-4 hardening (after the Phase 0-3 audit against `docs/SPEC.md`)

Fixed, in the order requested:
1. **Docker applies migrations before starting.** `scripts/docker-entrypoint.sh` runs `prisma migrate deploy` and then `exec node server.js`, so a failed migration stops the container instead of serving an empty schema. The Prisma CLI is installed in its own `/prisma-cli` directory in the image (copying only `prisma`, `dotenv` and `@prisma` was tried first and failed with `MODULE_NOT_FOUND: effect`, because the CLI's dependencies are hoisted). Also added `.dockerignore` (previously `COPY . .` would have put `.env` into the build stage), `openssl` for Prisma on Alpine, and `.gitattributes` forcing LF on shell scripts.
   **Not verified in Docker**: this machine has no Docker. What was verified: the same entrypoint logic against an empty database (a new database, with the CLI installed standalone) applied every migration. The `Dockerfile`, `docker compose up` on a fresh volume, and the standalone image have still never been run. Do that on a machine with Docker.
2. **`AUTH_URL` everywhere** (`.env.example`, `docker-compose.yml`, docs). `NEXTAUTH_URL` is no longer referenced.
3. **`savePlan` enforces the PMBOK standard items** (`validatePlan(trusted, STANDARD_KEYS)` replaced the dead `[]`). Integration test: a hand-built plan without standard items is rejected and nothing is written; a stored plan whose standard keys were lost cannot be saved as-is. Mutation-checked (reverting the fix makes it fail).
4. **`npm run test:live`** (`tests/live/`, `vitest.live.config.mts`): minimal smoke test per real provider (connection, model list, one structured call). Providers without a key and model in the environment are skipped. Models come only from env. Never part of `npm run ci`.
5. **E2E wizard test deletes the project it creates.**
6. **Coverage includes `src/lib/plan/`** (92% statements).

Decisions applied:
- **Quadrant threshold** is an Org Admin setting, `Organization.quadrantThreshold`, default 4, allowed 2-5, edited at `/admin/settings` (permission `org:manage_settings`, Org Admin only), audited. The quadrant function itself is Phase 4.
- **Rate limiting** sits behind a `RateLimitStore` interface (`src/lib/ai/rate-limit.ts`); `enforceRateLimit` is async. A Redis store only needs `get` and `increment` and a call to `setRateLimitStore()`. The default is in-memory (single instance for V1).
- **Real-AI trial**: you will put a key in your local `.env`. Nothing in the repo asks for or stores keys; `.env` is gitignored and `.dockerignore`d.

Spec gaps closed (from the audit):
- **Org onboarding** (`/onboarding`) with the skippable "connect an AI provider" step; new signups land there, a banner reminds admins until finished or skipped. Existing orgs were backfilled as onboarded.
- **Light/dark mode** (`next-themes` provider mounted, toggle in the header, persists).
- **Projects list**: search, status and type filters. RAG shows "n/a" until baseline and progress exist (Phase 7).
- **Admin: Calendars and holidays** (`/admin/calendars`): weekend days, public holidays and blackouts per calendar; cannot delete the last calendar or one a project uses.
- **Admin: Organization settings** (`/admin/settings`): name, default currency, quadrant threshold, logo (PNG/JPEG/WebP data URL up to 150 KB, magic-byte checked, no SVG; the image itself is never written to the audit log). The logo shows in the header.
- **Team page** (`/projects/[id]/team`): add, re-role and remove members (Editor, Contributor, Viewer), owner shown separately and protected, people must belong to the same org. Linked from the projects list. The full project workspace tabs do not exist yet; this is a standalone page.
- **Automated "keys never reach the browser" browser test**: saves a canary key through the UI, then scans every document, fetch and XHR body and the live DOM for it.
- **Browser drag test**: a real pointer drag reorders a task in the WBS editor, renumbers it, and survives a reload. Also gave `DndContext` a stable `id` (it caused a dev hydration warning).
- App title was still "Create Next App"; now "PMO Planner".

Still not done (deliberately left):
- "Regenerate with..." provider picker in the UI (optional in the spec; API supports it).
- My Tasks (needs assignments and progress, Phase 7), Template Library (Phase 9), the rest of the project workspace tabs (built phase by phase), dashboards.
- Keyboard-accessible alternative for the WBS drag (dnd-kit's keyboard sensor is enabled but untested).
- The key-leak browser test has no negative control (no case proving it fails when a key does leak); the static code scan in `tests/unit/ai/key-secrecy.test.ts` remains the other half.

## 1b. Real-provider trial and the Gemini fixes

First contact with a real provider (Gemini, key in the local `.env`) found that **every WBS generation fell back to the template**: Gemini answered `400 INVALID_ARGUMENT` to the full WBS JSON schema, while the tiny schema in `test:live` passed. Fixed:

1. **Schema sanitizer** (`src/lib/ai/providers/sanitize-for-gemini.ts`, pure, wired into the Gemini adapter). Validation-only keywords (array/string/number bounds, `additionalProperties`, `pattern`, `default`, ...) are removed from the schema that is SENT; each removed bound is kept as text in the field's `description` (for example "3 to 14 items") so the model still sees the rule. The answer is still validated against the full Zod schema, so every rule stays enforced (tested: too few workstreams and an out-of-range duration are rejected). Tests cover every Zod schema exported from `src/lib/ai/schema/` automatically: today the clarifying, WBS and section schemas. **Stakeholder, RACI and risk schemas do not exist yet (Phases 4 and 6); they join the suite as soon as they are added to that folder.**
2. **Transient-error retry** (`src/lib/ai/retry.ts`, used by the orchestrator). HTTP 429 and 503 are waited out with exponential backoff (+/-20% jitter), honouring `Retry-After` (seconds or date), `retry-after-ms` and Google's `retryDelay`; they are not validation failures, use no validation retries, and persist only into the fallback chain. A provider asking for more than the maximum wait (for example a daily quota "retry in 13h") is not waited for. Configure with `AI_RETRY_MAX` (3), `AI_RETRY_BASE_DELAY_MS` (1000), `AI_RETRY_MAX_DELAY_MS` (30000). Each try gets a fresh timeout. The OpenAI and Anthropic SDKs' `Retry-After` headers are verified over HTTP; the Gemini SDK does not expose headers, so its delay is read from the error body.
3. **`test:live` can no longer pass while WBS generation fails.** Each configured provider also runs the real clarifying schema and the real WBS schema and system prompt, then pushes the answer through `planFromAI` and plan validation, as the wizard does. Mutation-checked: with the sanitizer disabled the live WBS test fails with the same 400.
4. **Tests no longer see real keys.** Putting a real key in `.env` made 7 integration tests wait on real API calls. Unit and integration configs now blank every provider variable (`tests/helpers/clear-provider-env.ts`; blank rather than deleted because Prisma re-reads `.env` for undefined variables), and the Playwright dev server gets blank provider variables. Only `vitest.live.config.mts` sees real keys.

**Trial result** ("a 2-day company conference for 300 employees", `gemini-3.5-flash-lite`, 25.7 s): `source=ai`, no fallback, no repairs, validation clean. 9 workstreams, 41 activities, 4 gates, 15 of 15 PMBOK standard items. Reads like a real conference plan (venue RFP, AV, registration portal, speaker briefing, day 1 and day 2 execution, feedback survey).

**Quality problem the trial exposed, now fixed:** the 11 standard artifacts came back duplicated. The model wrote verb-led names as the prompt asks ("Draft Project Charter"), and `ensureStandardItems` adopted an AI activity as a standard item only on an exact name match, so it added its own copies. Fix, in two layers:
1. **Matcher** (`src/lib/plan/standard-match.ts`, pure): an activity is adopted as a standard item when its normalised name (case, punctuation, "&" to "and", leading action verbs and fillers such as Draft/Develop/Compile/Conduct/Weekly removed) EQUALS a listed alias. Deliberately no substring or fuzzy matching ("Weekly risk register review" is not the Risk Register). Gates and artifacts never match each other ("Formal Closure and Sign-off" is the closure artifact, not the Closure Sign-off gate). Exact name still wins. Add aliases there when a real run shows a new wording.
2. **Prompt** (`generate-wbs@2`): asks for the standard items under their exact names, once each. Prompt version is logged per call.
Verified on real output: the first re-run removed 10 of 11 duplicates and exposed one more wording ("Formal Closure/Sign-off", the SPEC's own phrase), now an alias with a regression test; the next real run had 15 of 15 standard items, no duplicates, no stray "Project Management" workstream (`source=ai`, 34 activities, 5 workstreams, 27 s). Unit tests use the names the real model returned.

**What the real plans are like:** sensible and conference-specific (venue RFP and contract, registration portal, speaker recruitment, AV procurement, catering), with realistic three-point durations and role owners. Weaknesses seen on the lighter model: no explicit "run the event, day 1 and day 2" activity in one run, and some on-site activities lumped into single tasks. These are prompt-quality items to judge on a stronger model, not validation failures.

**Free-tier quota note:** Gemini's free tier is about 20 requests per day per model and 5 per minute. A day of testing exhausted `gemini-3.5-flash`; quotas are per model, so the trial ran on another model. Models are set in `.env`, never in code. A paid key avoids this. The key that was pasted into chat for the trial should be rotated.

## 1c. Phase 4: stakeholders

**Built**
- **Pure logic** (`src/lib/stakeholders/`, 98% coverage): `quadrantFor(power, interest, threshold)`, `placeInQuadrant` (the move used by the grid), register validation (power and interest are integers 1-5), role-name matching, the type- and scale-aware no-AI fallback, and the mapping of untrusted AI output into rows.
- **Org threshold**: "high" means a score at or above `Organization.quadrantThreshold` (default 4, an Org Admin setting made before this phase). It is applied everywhere: on save, on every read, in the grid, in the AI prompt (`highThreshold`) and when dragging. **The quadrant is never taken from the AI or the client**: the AI's `suggestedQuadrant` is discarded (and a note says when it disagreed), a client-sent `quadrant` is ignored, and changing the org threshold re-derives every project's quadrants on the next read.
- **AI capability `suggestStakeholders`** (`src/lib/ai/capabilities/stakeholders.ts`, prompt `suggest-stakeholders@1`, schema `src/lib/ai/schema/stakeholders.ts`): goes through `runCapability` (retries, fallback chain, template fallback, usage log, 429/503 backoff). The org library is passed in and the prompt says library roles first, then the spec's private-sector defaults, then anything project-specific. Output: name, role on this project, library role, internal/external, power, interest, attitude, concerns, engagement strategy, suggested quadrant. A Mock fixture exists, so dev, tests and demos work with no key. An answer with fewer than 3 distinct stakeholders is re-prompted.
- **Gemini sanitizer**: the stakeholder schema is covered. The sanitizer tests now discover every schema file in `src/lib/ai/schema/` with a glob (wizard and stakeholders today; RACI and risk schemas join automatically), plus explicit stakeholder checks and an over-HTTP test through the real Gemini adapter proving the removed rules (3 to 25 items, scores 1 to 5) are still enforced by Zod.
- **No-AI fallback** (`templateStakeholders`): library roles first (their concerns kept; a library role matching a default takes its starting scores; an organization-specific role is always included with neutral scores), then the 19 spec defaults filtered by type and scale (Board only for Enterprise, Regulators only where approvals are likely). Verified for every project type and scale.
- **Service layer** (`src/server/stakeholders.ts`, `src/server/stakeholder-library.ts`): edit rights and DRAFT/PLANNING required (`loadEditable`); a save synchronises the whole register in one transaction (existing ids must belong to this project, new ids get server ids, a linked user must belong to the actor's org, quadrant derived), audited. "Suggest more" only adds roles not already in the register and never overwrites edits. Library CRUD needs `org:manage_library` (Org Admin), is audited, validated, unique per organization by role name (any spelling), capped at 200 roles.
- **UI**: Org Admin **Stakeholder library** screen (`/admin/library`, in the nav). Wizard **Step 4**: suggestions on first visit with streaming progress, then an editable register (name, role, power, interest, attitude, quadrant select, concerns, engagement strategy, internal/external, link to an org user, contact email; add, remove, "Suggest more"), autosave, read-only when the project cannot be edited, and the **power/interest grid**: four quadrants, chips you drag with the pointer (dnd-kit, stable context id), or move with the arrow keys on a focused chip (up/down power, left/right interest, focus stays on the chip), or via the quadrant select in the register.

**Tests added**: 58 unit (model, suggest, sanitizer), 25 integration, 8 Playwright. Integration covers library permissions, isolation and audit; register round trip, ordering, forged quadrant, threshold change, linked-user and foreign-id checks, other organization, baselined project, cascade delete; Mock-provider suggestions; and, through a real adapter against the fake server, library and threshold reaching the model, canonical library names, garbage then template fallback, and re-prompting. **Mutation-checked**: disabling each of six guards (foreign stakeholder id, linked-user org check, library permission, library ownership, server-derived quadrant, editable-state guard) makes a test fail. Playwright covers first-visit suggestions, a real pointer drag with persistence, the keyboard path, register editing and persistence, read-only mode, the org threshold flowing from Settings into the grid, and the library screen.

**Bugs found by the browser tests and fixed**: keyboard focus was lost when a chip changed quadrant; a newly added row's details collapsed after the first autosave (its id changed); and the existing admin settings test changed the shared demo org's threshold, which made parallel runs flaky (it now uses its own throwaway organization).

**Decisions made in this phase**
- Register order is creation order (no manual reordering); new rows get increasing timestamps because a transaction shares one `now()`.
- The grid is the spec's 2x2, not 5x5; exact scores are edited in the register.
- The same person may be linked to several stakeholder roles.
- Library roles carry only name, internal/external and default concerns (no default scores); scores are assessed per project.
- Stakeholder names are roles or groups ("CFO / Finance"), never invented personal names; real people are linked afterwards.

**Not verified**: stakeholder suggestions from a REAL model have not been tried (no live calls were made). The prompt, schema and sanitizer are tested against the fake server and the real Gemini adapter code path, but real output quality, and Gemini's acceptance of this schema, are unconfirmed until `npm run test:live` is run.

## 2. What was built

### Phase 0: foundation
- Next.js 16 (App Router, Turbopack, TS strict), Tailwind v4, shadcn/ui, ESLint flat config, Prettier.
- Prisma schema with 30+ models, all tenant-scoped and indexed. `forOrg()` Prisma extension and `guards.ts` for tenancy.
- AES-256-GCM encryption helper (`src/lib/crypto/encryption.ts`).
- Docker Compose (app, Postgres, optional Ollama profile), multi-stage Dockerfile, `.env.example`.
- `scripts/check-no-hardcoded-models.mjs`: fails CI if any literal AI model ID appears in `src/`, `prisma/`, `tests/` or `scripts/`. Verified to catch a planted violation.
- `scripts/ci-test.sh` (`npm run ci`): 8 steps from format check to Playwright.

### Phase 1: auth, tenancy, audit
- Auth.js v5, JWT sessions (12h), credentials login (bcrypt). Role and org are re-read from the DB on every request, so role changes apply immediately.
- Signup creates the organization, its first Org Admin and a default Sun-Thu calendar. Google/Entra ID only turn on when env vars exist and only sign in users an admin already created.
- RBAC in `src/lib/auth/permissions.ts` with project-level overrides. Org Viewer can never be raised above read-only. Last Org Admin cannot be demoted.
- `proxy.ts` is only a session gate; real checks are in `src/server/*` services that take an `Actor`. A foreign project id and a missing one return the same error.
- Audit log with secret redaction (`redactSecrets`), written in the same transaction as the change.
- Pages: login, signup, projects list, Admin > Users. Seed: demo org, 4 role users, calendar + sample holidays, 19-entry stakeholder library, one project.
- `npm run db:local` runs an embedded UTF-8 Postgres on port 54329 (no Docker needed).

### Phase 2: AI layer
- Adapters: one OpenAI-protocol adapter (OpenAI, Azure OpenAI, OpenRouter, Ollama/compatible), Anthropic (forced tool use, `cache_control`), Gemini (`responseJsonSchema`), Bedrock (Converse + forced tool), Mock.
- `runCapability` orchestrator: up to 2 validation retries with the error sent back to the model, fallback chain, built-in template fallback with a user notice, monthly cost/token caps per provider, per-user/per-org rate limits, a log row per attempt in `AIGenerationLog`.
- Provider resolution: org DB settings, then env vars (only if a model is set), then Mock (never in production). No model name is hardcoded.
- Credentials encrypted at rest, shown only as a hint (`sk-L...3210`), scrubbed from error text and the audit log.
- Admin UI at `/admin/ai`: providers, test connection, live model list with free-text entry, default + fallback chain, per-capability routing, pricing, usage and cost report at `/admin/ai/usage`.
- Verified on a running app: a stored key never appeared in the HTML or RSC payload of any page.

### Phase 3: wizard Steps 1-3
- Step 1 intake (all brief fields, autosave, resume). Step 2 AI clarifying questions with rationale and quick answers. Step 3 editable WBS tree.
- WBS editor: add/rename/delete, drag and indent to reorder and reparent, O/M/P durations with live PERT, FS/SS/FF/SF with lag, circular links never offered, "Regenerate this stream", "Ask AI to add activities for X", streaming progress with skeletons.
- Pure plan model in `src/lib/plan/` shared by editor and server (ops, validation, cycle detection, id remap).
- PMBOK standard artifacts and the 4 gates enforced for AI output and templates; they can be renamed but not deleted (`Activity.standardKey`).
- 13 built-in templates (one per project type), also the no-AI fallback. Versioned prompts in `src/lib/ai/prompts/`.
- `planFromAI` repairs untrusted model output and reports every repair. The orchestrator has a `finalize` hook so domain failures are re-prompted like schema failures.
- `savePlan` is hardened and mutation-tested: removing the foreign-id guard, trusting client standard keys, or skipping cycle validation each made a test fail.

## 3. Decisions made

**Decided by you**
- One user belongs to exactly one organization (`Membership.userId` is unique).
- Phase-by-phase delivery with a pause and summary after each phase; git commit per phase, no remote.
- Build everything, run what is runnable here, you run `docker compose up` yourself.
- Recommended defaults for stack deviations (below) and an in-process Postgres for local verification.

**Decided by me (flag if you disagree)**
- **Prisma pinned to v6.19**, not v7: v7 requires a custom client output path and `prisma.config.ts` changes; `@auth/prisma-adapter` and tooling lag.
- **Next.js 16 without Cache Components/PPR**: nearly every route is per-tenant dynamic data.
- **`legacy-peer-deps=true`** in `.npmrc`: the Gantt libraries only declare a React 18 peer; Next 16 needs React 19.
- **shadcn `base-nova` style** (`@base-ui/react`, `Field` components, `cn` package), not the classic Radix `Form` pattern.
- **Zod 4 native `z.toJSONSchema`**; removed `zod-to-json-schema`.
- **JWT sessions**; SSO never creates accounts.
- **Rate limiter is in-memory** (per process). Multi-instance needs a shared store.
- **`@dnd-kit`** for drag and drop.
- **Activities are addressed by model-invented `key`** in AI schemas; ids and WBS codes are always assigned by our code.
- **Capability schemas use `.nullable()`**, not `.optional()`, for strict structured-output modes.
- **Env-configured providers need a model**; we never invent one.
- **Costs come only from admin-entered pricing**; no price means tokens logged, cost null.
- **WBS codes are derived** from tree position, never typed.
- **Wizard `wizardStep` is a high-water mark** and editing is only allowed in DRAFT/PLANNING.

## 4. Known bugs and gaps

Items 1, 2, 7, 8, 9, 13 from the earlier list are fixed (see section 1a). What remains, roughly by how likely it is to bite:

**Probably broken, unverified**
1. **Docker has never been run** (still true; no Docker on the dev machine). The entrypoint migration logic was verified outside Docker (section 1a), but the `Dockerfile`, `docker compose up` on a fresh volume, and the standalone image are untested because there is no Docker here. First thing to do on a machine with Docker: `docker compose up --build` on a fresh volume, then log in with the seeded demo user (seed is not run by the container; run `npm run db:seed` against it or sign up).
2. **Bedrock adapter has never made a real call.** Only its constructor/region checks are tested; there is no fake server for the AWS protocol. Coverage for `bedrock.ts` is about 12%.
3. **Only Gemini has been exercised against a real service.** OpenAI, Anthropic, Azure, OpenRouter and Ollama were tested against a fake server that copies their wire formats; `npm run test:live` is ready for their keys. Anthropic and OpenAI have schema rules of their own (strict mode) that the fake server cannot reveal, so expect a similar first-contact surprise.
4. **Real AI output quality: one trial only.** One Gemini run produced a sensible plan, but duplicated every standard artifact (section 1b). The clarifying-questions and section-regeneration prompts have not been judged on real output.
5. **`gantt-task-react` has never been rendered.** It is installed but unused until Phase 5, and it declares a React 18 peer dependency. Check this first in Phase 5.

**Known defects in committed code**
6. **Embedded Postgres does not auto-start.** `npm run db:local` must be running for integration and E2E tests (it is stopped at the end of each session).
7. **`@auth/prisma-adapter` is installed but unused** (JWT sessions). The `Account`, `Session` and `VerificationToken` tables exist but are never written.
8. **Seed holidays are made-up placeholder dates.**
9. **No keyboard test for the WBS drag** (the pointer drag is covered).
10. **Rate limiter is in-memory.** Fine for one instance; swap the store for several (see section 1a).
11. **Logo is stored as a data URL in the database column** (max 150 KB). Fine for V1; move to object storage if logos get larger or are needed in exports at scale.
12. **Playwright E2E and the dev server share the demo org.** The admin E2E test restores the settings it changes and deletes the orgs it creates, but a crash mid-test could leave the demo threshold at 5 or a leftover org; re-seeding fixes the demo org.

**Phase 4 follow-ups**
- Stakeholder suggestions from a real model are untried (see section 1c).
- `Stakeholder.linkedUserId` has no Prisma relation (it is validated in the service instead); a hard foreign key would need a migration.
- The register has no manual ordering and the grid is 2x2 only.
- The stakeholder library has no per-role default power/interest.

**Security/hardening not done**
13. No login rate limiting or account lockout, no email verification, no password reset (needs an email provider decision).
14. Demo seed password `Demo1234!` is public in the repo.

**Spec items not yet built (not assigned to a phase)**
- "Regenerate with..." per-generation provider picker (API and orchestrator support it).
- My Tasks, Template Library, the project workspace tabs other than Team (built phase by phase).
- `next-intl` is installed but not wired; `messages/` holds placeholder stubs (Phase 10).

**Caveats on content**
- The 13 templates are my own authoring and no domain expert has reviewed them.
- The stakeholder library default concerns in the seed are my wording.

## 5. Environment notes (this machine)

- Node is a portable install at `C:\Users\kille\tools\node-v22.14.0-win-x64`; it is not on the default PATH. Run `export PATH="/c/Users/kille/tools/node-v22.14.0-win-x64:$PATH"` in each new bash session. No Docker, no admin rights, no Python.
- Playwright Chromium is installed (`npx playwright install chromium` worked).
- Tooling quirks that cost time: large bash heredocs get truncated, so write source files with the editor tool; bash `/tmp` and Node's `/tmp` are different directories on Windows; `sed` patterns break once Prettier has reformatted a file, so prefer the edit tool.
- `.env` is gitignored. It needs `DATABASE_URL` (port 54329 for the embedded DB), `ENCRYPTION_KEY`, `AUTH_SECRET` and `AUTH_URL="http://localhost:3000"`. `.env.example` lists everything.

**To get back to a green baseline:**
```bash
npm run db:local          # leave running in its own terminal
npx prisma migrate deploy && npm run db:seed
npm run ci                # SKIP_E2E=1 / SKIP_INTEGRATION=1 to skip steps
```

## 6. What Phase 5 should start with

Phase 5 scope (spec): scheduling engine with full unit tests, calendar, wizard Steps 5-6, Gantt, feasibility warning.

**Before writing code**
1. Run the baseline and confirm `npm run ci` is green on a clean checkout.
2. Run `npm run test:live` once to confirm Gemini accepts the stakeholder schema (the live test exists but has not been run), then re-judge real stakeholder quality.
3. `gantt-task-react` has never been rendered and declares a React 18 peer dependency: render a tiny chart first and decide whether to keep it.

**Build order**
1. **Pure scheduler first** in `src/lib/scheduler/` with at least 90% coverage: working-day calendar (`isWorkingDay`, `addWorkingDays`, `workingDaysBetween`; weekend days default Fri+Sat; holidays and blackouts), dependency graph (reuse `src/lib/plan/graph.ts` cycle detection), CPM forward/backward pass with total float, PERT (O+4M+P)/6 with a most-likely option, fit-to-window with buffer, feasibility warning with the five resolution previews, auto re-plan diff.
2. **Calendar data**: holidays are stored as UTC-midnight dates (`Holiday.date`); read them as `YYYY-MM-DD` and never through local time. Project-specific blackouts use `Holiday.projectId`.
3. **Gate approvers come from the stakeholder register** (now exists): each of the four gates needs an approver chosen from the project's stakeholders. `PlanActivity.ownerRole` is still free text; consider matching it to a stakeholder's name so owners resolve to stakeholders (Phase 6 RACI needs stakeholders as columns too).
4. Steps 5 (timeline) and 6 (schedule + Gantt + feasibility) replace the placeholder branch in `src/app/(app)/projects/[projectId]/wizard/[step]/page.tsx`; Step 4's "Next" already navigates to step 5.
5. Keep the AI out of dates: the AI proposes durations and links, only the scheduler computes dates. The estimateFeasibility capability (if used for the "what to defer" suggestions) must also go through `runCapability`, with its schema in `src/lib/ai/schema/` (the sanitizer tests pick it up automatically).

## 7. Decisions (resolved)

1. **Real-AI trial:** yes; the user puts a key in their own `.env`. Never ask for keys in chat, never commit `.env`.
2. **Quadrant threshold:** "high" = 4 or above, as an Org Admin setting (default 4, range 2-5).
3. **Live provider tests:** minimal `npm run test:live` added now; full coverage stays in Phase 10.
4. **Rate limiting:** single instance for V1, behind a store interface so Redis can be added without changing callers.
