# PMO Planner: Progress Log

Status: Phases 0 to 8 are complete, with the Phase 7 follow-ups (change control, projects-list RAG; section 1g) and Phase 8, the exports (section 1h). Phase 9 (template library) is next and has not been started.
For architecture and conventions read `CLAUDE.md`; the functional spec is `docs/SPEC.md` (verbatim copy of the original brief); this file is the project history, open issues and next steps.

## 1. Summary

| Phase | Commit | Scope | Status |
|---|---|---|---|
| 0 | `0e0b8d5` | Scaffolding, Docker, Prisma schema, lint/format, CI script | Done |
| 1 | `1fbdb20` | Auth, RBAC, tenant isolation, audit log, seed | Done |
| 2 | `16bb6fc` | Provider-agnostic AI layer, orchestrator, Admin AI settings | Done |
| 3 | `a22d66e` | Wizard Steps 1-3, WBS editor, 13 templates, PMBOK enforcement | Done |
| 4 | see git log | Stakeholder library screen, AI stakeholder suggestions, power/interest grid, wizard Step 4 | Done (section 1c) |
| 5 | see git log | Scheduling engine, calendar, wizard Steps 5-6, Gantt chart, feasibility warning, WBS prompt v3 | Done (section 1d) |
| 6 | see git log | RACI matrix, risk register with heat map, communication plan, wizard Step 7 | Done (section 1e) |
| 7 | see git log | Approve & Baseline, progress tracking, dashboard, auto re-planning diff, drag-to-reschedule, Milestones and Gates tab | Done (section 1f) |
| 7b | see git log | Change control after a baseline; real RAG on the projects list | Done (section 1g) |
| 8 | see git log | Exports: Excel (with Change Log), PDF plan, PowerPoint status deck, MS Project XML, CSV | Done (section 1h) |
| 9-10 | n/a | Template library, i18n/E2E | Not started |

Phase 2 was amended after its first commit (to remove a stray `.dev.log`), so its hash is `16bb6fc`, not the `e73ad5c` quoted earlier in chat. The Phase 1 commit still contains that `.dev.log` in history; harmless, `*.log` is now gitignored.

**Test status after Phase 8** (full `npm run ci`, all green, run on this machine):
- 1002 unit tests passed, 2 skipped (37 files); scheduler coverage 98% statements, 91% branches, 100% functions, 99% lines
- 257 integration tests passed against a real PostgreSQL (12 files)
- 39 Playwright tests passed in real Chromium
- `npm run test:live` (not part of ci): last run (before Phase 4) 6 tests passed against real Gemini. Live tests for the stakeholder schema (Phase 4) and for the RACI, risk and communication-plan schemas (Phase 6) have **not been run** (no live AI calls were made, as instructed).
- typecheck, ESLint, Prettier, the hardcoded-model guard and `prisma validate` and `next build` all pass

Tests added per phase: Phase 1 = 21 unit + 18 integration; Phase 2 = 112 unit (+2 skipped) + 20 integration; Phase 3 = 169 unit + 26 integration + 2 E2E. The smoke test is from Phase 0. The hardening pass added 11 unit, 26 integration and 5 E2E tests. Phase 6 added 82 unit, 21 integration and 3 E2E tests. Phase 7 added 82 unit, 23 integration and 4 E2E tests. The change-control and RAG follow-ups added 33 unit, 31 integration and 3 E2E tests; stakeholders/RACI in change requests and the sponsor warning added 28 unit, 9 integration and 1 E2E test. Phase 8 added 102 unit, 18 integration and 2 E2E tests. It also made the Phase 6 risk-register E2E wait for its autosave to reach the database instead of pausing a fixed 1.5 seconds (it failed once under parallel load in the full run).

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

## 1d. Phase 5: scheduling engine, Steps 5-6, Gantt, feasibility

**Gantt library check (asked for before building):** `gantt-task-react` 0.3.9 declares `react: ^18` but **works on our React 19.3**. Verified in a real browser with the real wrapper (day, week and month zoom, critical bars, milestones, dependency arrows, tooltip, no console errors) and again by the Step 6 browser tests. No library switch was needed, so none was asked about. Quirks found and handled in `src/components/gantt/gantt-chart.tsx`: the library sorts `displayOrder: 0` last (numbering starts at 1), it only hides a group's children when given `onExpanderClick`, its default list showed the exclusive end date (we draw our own list with true first and last working days), and day columns needed to be wider. The wrapper takes plain rows in and no library types out, so the library can still be swapped.

**WBS prompt (`generate-wbs@3`)**: asks for the delivery itself as explicit activities: one per event day ("Execute Day 1", "Execute Day 2", ...) with set-up before and tear-down after, and equivalents for other project types (cut-over, hypercare, rollout waves, launch or move days), all depending on "Go-Live Approval", with the closing work after them. `ensureStandardItems` now also makes Lessons Learned and Formal Closure (and so Closure Sign-off) wait for every delivery activity downstream of Go-Live. Not verified against a real model (no live calls were made).

**Scheduler** (`src/lib/scheduler/`, pure, no AI, no I/O):
- `calendar.ts`: `YYYY-MM-DD` day strings and UTC day arithmetic only (no local-time conversion anywhere), `isWorkingDay`, `nextWorkingDay`/`prevWorkingDay`, `addWorkingDays`, `workingDaysBetween`/`Inclusive`, `WorkAxis` (numbered working days). Weekend days are configurable (default Friday and Saturday); holidays and blackouts are dates.
- `schedule.ts`: CPM on working-day boundaries. Because the timeline contains only working days, **nothing can land on a weekend day, holiday or blackout by construction**. FS, SS, FF and SF with lag or lead; summaries roll up (a link to a summary constrains all its leaves; an SS or SF link from a summary is driven by its earliest-starting leaf); durations are rounded up to whole working days (PERT or most likely); milestones and gates take 0 days and are dated on the last working day before them; float, critical path, deadline float; cycles rejected by name.
- `fit.ts`: critical path L, buffer B = ceil(L x pct), placed as lead-in before the gates in proportion to the work before each, and required = L + B. Whatever part of B did not lengthen the schedule (a gate off the critical chain) is carried at the end, so contingency is never absorbed by float. Reports window, required, slack or shortfall, projected finish, start adjusted.
- `options.ts`: the five resolution options with previews that are real re-schedules: extend, parallelize (FS to SS with half the predecessor as lag, greedy), reduce scope (never standard items, gates, milestones or the last child of a group; successors keep their predecessors), add resources (shorten to 75%, each task at most once), remove buffer. Every candidate is a real activity or link from the plan.
- `replan.ts`: diff against the previous saved schedule (moved, resized, became or stopped being critical, added, removed, shifts in working days) and conflicts (finish at risk, negative float, slipped milestones, start moved).
- **Tests**: 169 unit tests, including 500 randomised plans (groups, milestones, gates, all four link types, lags, leads, random weekends, holidays and buffers) checked against an independent oracle that nothing is on a weekend day or holiday and every link is honoured; all 13 built-in templates under a Sun-Thu and a Mon-Fri calendar; a 120-task serial chain across holidays; and the hand-computed cases.

**Data**: migration adds `Project.scheduleBasis` (most likely or PERT) and `Activity.approverStakeholderId` (a gate's approver, from the project's stakeholder register; cleared automatically if the stakeholder is removed).

**Server** (`src/server/schedule.ts`, actions in `src/app/(app)/projects/schedule-actions.ts`): timeline load and save (validated, calendar must belong to the org, audited); project blackout dates (a project can only remove its own); `computeScheduleView` (read-only, view rights); `commitSchedule` (saves planned, early and late dates, float and the critical flag, plus a suggested approver on gates that have none; edit rights; audited); `applyFeasibilityOption` (options are **re-computed server-side** and only change keys the engine itself proposed are accepted, a forged or unknown key rejects the whole request; plan changes go through `savePlan`, so its checks apply; a preview equals what is applied); `setGateApprover`.

**UI**: Step 5 (dates, calendar and weekend, live working-day count from the same calendar code, holiday list, project blackouts, PERT or most-likely, buffer, warnings; autosave). Step 6 (summary tiles, the feasibility warning in the spec's wording with every option's effect, risk note and Apply, per-change checkboxes, a confirm step for deleting scope, conflicts, changes since the last save, the Gantt chart with Day/Week/Month zoom, collapsible groups, legend, gate approvers, "Save schedule and continue").

**Tests added**: 180 unit (scheduler 169, prompt 5, delivery wiring 6), 40 integration, 10 Playwright. **Mutation-checked**: disabling each of seven guards (calendar ownership, blackout scoping, approver in project, forged change keys, saving needs edit rights, timeline view permission, schedule view permission) makes a test fail, except the schedule view-permission check, which is redundant with the same check inside `loadPlan` (so removing one alone changes nothing). The forged-keys guard was first missed; a test for a valid key mixed with a forged one now catches it.

**Bugs the tests found and fixed**: a zero-day estimate came out as negative zero; the greedy options could shorten the same task repeatedly (each task or link is now proposed once); the buffer was absorbed by float when gates were off the critical chain (see `fit.ts` above); the Gantt collapse did nothing without `onExpanderClick`; and a flaky integration check read audit rows written by the browser tests (now scoped to its organization).

**Decisions made in this phase**
- Dates are calendar-day strings everywhere; the database stores UTC midnight.
- Gates and milestones are shown on the last working day before them; work after them starts on the next working day.
- Calendars come from the org; "per project" is the choice of calendar plus project blackout dates, not a separate weekend override.
- The schedule view is computed on demand; saving is explicit (the "Save schedule" button, or applying an option). Saving a schedule that misses the finish date is allowed ("Save anyway"), with the warning kept visible.
- Applying "reduce scope" deletes activities from the plan (after a confirmation); it never touches PMBOK standard items or gates.

**Not done (deliberate)**
- **The `estimateFeasibility` AI capability.** The spec has the AI suggest which links to overlap and what to defer. The engine already proposes real, previewed candidates deterministically, so feasibility works with no AI at all. An AI ranker that only selects among those candidates (never invents one, never touches a date) can be added later without changing the engine; it would need its schema in `src/lib/ai/schema/` (the sanitizer tests pick it up), a Mock fixture and a live test.
- Drag-to-reschedule and baseline-versus-actual bars (Phase 7, with re-planning). The chart is read-only.
- Shading weekends and holidays on the chart (the library cannot; the list and the tooltip carry the dates and the page states the working week).
- A per-workstream buffer (project-level only).
- Real-model verification of the new prompt (`generate-wbs@3`): not run.

## 1e. Phase 6: RACI, risk register and heat map, communication plan

**What is built** (wizard Step 7 "Review", three tabs, each autosaves on its own):
- **RACI matrix.** Leaf activities and gates down, stakeholders across. A cell cycles empty, R, A, C, I on click or Enter/Space; making someone Accountable demotes the previous Accountable to Responsible. Violations (no Accountable, several Accountable, no Responsible) are recomputed live with the same rules the server uses, the row is highlighted with a text reason, and a summary lists them. Saving never refuses an incomplete draft; the violations are returned and shown so the Phase 7 baseline step can block on them.
- **Risk register.** 2 to 4 risks per workstream (AI, with a template fallback), each with description, category, cause, likelihood and impact (1-5), score, response strategy, mitigation actions, owner role, status, trigger and linked activities. Score and level are always computed (score = likelihood x impact; Low <= 4, Medium <= 9, High <= 14, Critical above), never typed or trusted from a client. A 5x5 heat map counts open risks per cell; clicking a cell filters the register; closed risks are left off the map.
- **Communication plan.** One item per stakeholder (plus the project team) from the stakeholder quadrants: information needed, format, frequency, channel, owner. Recurring meetings (daily, weekly, bi-weekly, monthly) are expanded into dates by the scheduler's working-day calendar and drawn as markers on a timeline strip in the tab. **Meeting dates are never chosen by the AI** and never fall on a weekend day, holiday or blackout (property-tested, and checked in the browser).

**Layout**: `src/lib/raci/`, `src/lib/risks/`, `src/lib/comms/` (pure: model, `from-ai`, template/default and repair), `src/lib/ai/{schema,prompts,capabilities}/` (`raci.ts`, `risks.ts`, `comms.ts`, `raci-risks-comms.ts`), `src/server/governance.ts` (load/save/generate for all three), `src/app/(app)/projects/governance-actions.ts`, `src/components/{raci,risks,comms}/`, `src/components/wizard/{review-step,governance-parts}.tsx`. Generation is three more tasks (`raci`, `risks`, `comms`) on the existing `POST /api/wizard/generate` stream. Prompt versions: `generate-raci@1`, `generate-risks@1`, `generate-comm-plan@1`.

**Design decisions**
- **AI refers to things by short keys** ("a12", "s3", "w2"), never ids, names or dates; the answer is mapped back through those keys, then **repaired by deterministic code** so a saved result always obeys the rules: `completeRaci` guarantees one Accountable and at least one Responsible per activity (a randomised test found a repair gap here: two Responsible, nobody Accountable); `risksFromAI` keeps 2-4 per workstream (tops up from the template); `commsFromAI` covers every stakeholder and the project team and strips "recurring" from a frequency that cannot repeat.
- **The Project Manager is a RACI column.** The PM is not in the stakeholder register by default, so generating a RACI adds a "Project Manager" stakeholder (internal, power 4, interest 5, linked to the project owner) if none exists. It then appears in the register like any other.
- **Generation only fills gaps**: RACI for activities with no row, risks for workstreams with fewer than 2, comm items for stakeholders with none. "Regenerate all" replaces everything and needs a confirmation in the UI. Edits are never overwritten by accident. Pending edits are flushed to the server before a generation merges.
- One role per person per activity (DB unique `[activityId, stakeholderId]`, enforced in the validator too).
- Meeting markers are on a strip in the communication tab, **not on the Step 6 Gantt**: a weekly series is 40+ markers and would drown the chart. Revisit if a combined view is wanted.

**Security**: every id in a payload is untrusted. Existing RACI activities and stakeholders, risk ids, risk workstreams and linked activities, comm item ids and comm stakeholders must belong to **this project**; foreign and missing ids give the same `ForbiddenError`. Saves need edit rights and a DRAFT or PLANNING project (`loadEditable`), reads need view rights, every save is audited (entity types `RaciMatrix`, `RiskRegister`, `CommunicationPlan`). **Mutation-checked**: removing each of seven guards (RACI foreign ids, risk ownership, risk workstream, risk activity, comm ownership, comm stakeholder, computed score) makes an integration test fail.

**Tests added**: 82 unit (RACI 33, risks and comms 49, including 300 random AI answers that must repair to a valid RACI, and meeting dates that must always be working days), 21 integration (`tests/integration/governance.test.ts`), 3 Playwright (`tests/e2e/governance.spec.ts`). The three schemas are covered by the Gemini sanitizer tests automatically. The three capabilities are in `tests/live/providers.live.test.ts` and **have not been run** (no live AI calls were made, as instructed).

**Test-infrastructure fix found on the way**: the Playwright dev server shares the 10-per-user-per-minute AI rate limit with every test, which made an older stakeholder test fail once the suite grew ("AI rate limit reached for this user"). E2E now raises the limits (`playwright.config.ts`); the limiter itself is still unit-tested at its real defaults.

**Not done (deliberate)**
- Real-model verification of the three prompts (live test written, not run).
- Risk and RACI **export** (Phase 8), the baseline check that blocks on RACI violations (Phase 7), per-risk history and a risk-owner link to people (owners are roles).
- The Step 7 "Milestones and Gates" tab from the spec was not built in Phase 6; it was built in Phase 7 (section 1f).
- Drag-and-drop or bulk edit in the RACI grid; filtering the grid by stakeholder.
- The RACI grid is a plain table of buttons (keyboard and screen-reader friendly, tested by label) but has no virtualisation: a 300-activity plan renders about 300 x columns buttons.
- Meeting dates are computed on load, not stored; "Daily" meetings produce a marker per working day (capped at 200 per series).

## 1f. Phase 7: baseline, progress tracking, dashboard, re-planning, drag to reschedule

Built in three committed slices: A (logic and services, `3c7867e`), B (UI, `e707690`), C (docs and the final CI run).

**What is built**
- **Approve & Baseline** (Step 7, new "Milestones and gates" tab: who approves each gate, the milestones, and the approval panel). It is refused, and the refusal LISTS each thing to fix with a link to where, while: the plan has errors, the RACI has violations, a gate has no saved approver (a suggestion is not an approver until accepted), there is no schedule (timeline incomplete, or a cycle), or there is any scheduling conflict other than a missed finish. **Only a missed finish date can be accepted instead of fixed**, with a written reason (10 to 2000 characters) that is stored inside the baseline snapshot and written to the audit log (`BaselineAcknowledgement`). Approving saves the schedule, writes baseline version 1, copies the baseline dates onto the activities and moves the project to BASELINED (EXECUTING on the first progress update).
- **Baselines are immutable.** Each is a new `Baseline` row with a full snapshot (activities with dates and links, RACI, risks, stakeholders, meeting dates, calendar, contingency, acknowledgement). No function updates or deletes one, and a database trigger (`baseline_no_update`) refuses an UPDATE (mutation-checked: dropping the trigger fails two tests). **Re-baselining** needs a written reason (and an acknowledgement if the finish is missed), requires that the accepted plan has no unconfirmed re-plan changes, creates version N+1 and keeps every earlier version untouched. The History tab lists versions with reasons, compares any two, and holds the re-baseline form.
- **Project workspace** `/projects/[id]` with tabs Dashboard, Gantt, Progress, History, Team, plus **My tasks** (`/my-tasks`, overdue / due this week / later across projects).
- **Progress tracking.** Status (Not started, In progress, Blocked, Done), percent complete, actual start and finish, comment, per-activity history. Rules are enforced by `normalizeProgress` (done means 100% and has a finish date, 100% means done, a milestone is done or not, no future dates, finish not before start). A team member can update only activities **assigned to them**; whoever can edit the plan can update and assign everything. Assigning needs the person to be on the project.
- **Dashboard**: overall and per-workstream percent, RAG, SPI, baseline / requested / forecast finish and the variance in working days, upcoming milestones and gates, overdue, due this week, top risks, a feasibility warning when the forecast misses the requested finish, and a banner when the plan needs re-planning.
- **Auto re-planning.** The current schedule (`computePlanSchedule`) is the plan adjusted for what really happened: done work keeps its actual dates and ignores its links; work in progress is pinned to its actual start with length = days already spent + planned length x (1 - percent) rounded up; work not started cannot start before today; the contingency fixed at baseline time stays fixed. The Gantt, Progress and Dashboard show the diff against the accepted plan (before/after of every changed activity, slipped milestones, finish at risk, negative float, dependency conflicts) and the plan changes only when the user clicks "Accept the new plan". The baseline never moves.
- **Gantt**: baseline bars and actual bars (thin rows under each activity, toggles), percent fill, a Today marker row, zoom, and **drag**. Drag semantics (decided with the user):
  - Moving a bar sets a **"start no earlier than"** constraint (`Activity.startNoEarlierThan`); resizing changes the **length in working days** (the left edge also sets the constraint, so the finish stays where it was dropped).
  - Dropped dates **snap to the nearest working day** (a Friday drop goes to Thursday, a Saturday drop to Sunday; ties go later); never a weekend day or a holiday.
  - Every drag is first **proposed** (nothing saved): the user sees the before/after diff and all conflicts, then confirms or cancels. Apply re-computes the proposal on the server and refuses a stale hash.
  - A drop that would break a link is **never applied**. It is reported as a `dependency_blocked` conflict naming the link that holds the activity back, the constraint is not stored (it would do nothing), and Confirm is disabled. To start earlier, change or remove the link. (The same message is used when the only thing holding it back is today or the project start.)
  - The constraint is **visible and removable** in the activity editor: the Step 3 WBS editor ("Start no earlier than" with Remove) and the workspace Gantt's activity panel (set / remove, through the same confirm step). The panel is also the keyboard alternative to dragging.
- **Clock helper** `src/lib/clock.ts`: `todayDay()` is the only source of "today" (a clock installed with `setClock`/`fixToday`, else `APP_FIXED_TODAY`, else the real UTC date). Pure functions take `today` as a parameter. Playwright fixes it to 2027-04-12. The Gantt today marker, SPI, overdue lists, RAG and forecasts are therefore deterministic in tests.
- **RAG thresholds** are Organization settings (`ragAmberPct` 95, `ragRedPct` 85, Admin > Settings). RED = SPI below the red threshold or forecast finish after the requested finish; AMBER = SPI below the amber threshold or forecast finish after the baseline finish.

**Layout**: `src/lib/baseline/` (`readiness`, `snapshot`), `src/lib/progress/` (`rules`, `metrics`, `gantt-rows`, `view-types`), `src/lib/scheduler/` additions (`forecast`, `reschedule`, `startNoEarlierThan` and `ignoreLinks` in `schedule`, `nearestWorkingDay`), `src/lib/clock.ts`, `src/server/baseline.ts`, `src/server/tracking.ts`, `src/app/(app)/projects/tracking-actions.ts`, `src/app/(app)/projects/[projectId]/(workspace)/` (layout, dashboard, gantt, progress, history, team), `src/app/(app)/my-tasks/`, `src/components/tracking/`, `src/components/wizard/milestones-gates.tsx`. Migration `20261029135049_phase7_baseline_tracking` (constraint column, RAG columns, immutability trigger).

**Security**: tracking has its own permission path because `loadEditable` blocks plan edits after a baseline: progress needs `project:update_progress` (and the activity assigned to the actor unless they can edit), rescheduling and assigning need `project:edit`, baselining needs `project:baseline`. Every activity, person and project id is checked against THIS project; a foreign id is the same "not found" as a missing one. Every write is audited (`Baseline`, `BaselineAcknowledgement`, `Progress`, `ActivityAssignee`, `Replan`, `Reschedule`). **Mutation-checked** (remove the guard, a test fails): assignee rule, activity-in-project, `update_progress` permission (needed a test with an assigned viewer), reschedule hash, re-plan hash, reschedule activity-in-project, reschedule edit permission, assign person-on-project, baseline blockers, acknowledgement reason, re-baseline reason, baseline permission, pending re-plan check, and the database trigger.

**Tests added**: unit (scheduler constraint/forecast/reschedule, readiness, snapshots, progress rules, SPI/RAG/lists/rollup, clock, Gantt rows and tasks), 23 integration in `tests/integration/baseline-tracking.test.ts`, 4 Playwright in `tests/e2e/tracking.spec.ts` (approve flow with the RACI generated in the browser, missed finish with a reason, the full tracking flow with real mouse drags including a blocked one and a re-baseline, and the team-member scope). No live AI calls were made.

**Not done (deliberate)**
- **Structure changes after a baseline** are handled by change requests (section 1g), not by the wizard.
- A started or done activity ignores ALL its incoming links (history is fact); an activity cannot be moved once started, and a done one cannot be resized.
- The Gantt today marker is a row, not a vertical line (the library only highlights the browser's own today); the library's bars are not keyboard-operable (the activity panel is the alternative).
- Dragging in the wizard's Step 6 chart is not enabled (read-only there); the workspace Gantt works for any status, including before a baseline.
- Drag into the task list area leaves the library waiting for a mouse-up inside the chart (a library limitation; the tests keep the pointer inside).
- Baseline snapshots store meeting dates for the requested window; they are not compared in the History tab.
- Not run: live AI tests for the RACI, risk and comm-plan capabilities (still unrun since Phase 6).

## 1g. Phase 7 follow-ups: change control after a baseline, and the projects-list RAG

**Change control** (`src/lib/change/`, `src/server/change-control.ts`, Changes tab at `/projects/[id]/changes`; migration `20261029201450_phase7_change_control`)
- **What a request can contain** (`ops.ts`): add activities (task, milestone or gate, with links), remove activities (with everything under them), add / change / remove a dependency. Added activities are named by a request-local key starting `new-`; operations run in order; an added activity can only depend on activities that exist or were added earlier. Added activities are appended (existing WBS codes do not move; removals renumber what follows). PMBOK standard items cannot be removed, and neither can work with progress recorded; nothing can be added under started work, a milestone or a gate.
- **Impact** (`impact.ts`, computed by the scheduler, never the AI): finish date before/after and the shift in working days, against the baseline and the requested finish; critical path count and which activities join or leave it; the re-plan diff against the ACCEPTED dates (so approving also accepts waiting drift); links that disappear; schedule warnings; what approval will fill in; what would block it. Stored on the request.
- **Who**: raising needs `project:edit` (team members, contributors, viewers and other organizations cannot). Deciding needs the user linked to the project's stakeholder named "Project Sponsor", or an Org Admin, plus project view access. **Whoever raised a request cannot approve it, even an Org Admin.** Organization setting "Allow self-approval of change requests" (Admin > Settings, off by default, `Organization.allowChangeSelfApproval`) lifts that for approvers who are also sponsor or admin; the approver must then write a justification (at least 10 characters), saved on the request (`selfApprovalReason`, `selfApproved`) and audited as `ChangeRequestSelfApproval`. A PM who is neither sponsor nor admin can never approve. The raiser cannot reject their own request (they withdraw it); the self-approval setting does not apply to rejection. Rejecting needs a written reason.
- **Approval re-runs the baseline readiness check on the CHANGED plan** (`checkBaselineReadiness`). A gate added without an approver gets `suggestApprover`'s pick; the RACI of added activities (and of a parent that lost its last child) is filled with `completeRaci` from the deterministic default. What is filled in is listed on the request ("Approval will fill in"). If violations remain (for example fewer than two stakeholders), or a gate still has no approver, approval is refused with the full list (`BaselineBlockedError`). A missed finish needs a written acknowledgement, kept in the new baseline and on the request, as at baseline time.
- **Approval is one transaction**: claims the request, removes/adds activities, renumbers, rewrites links, writes the RACI, saves the accepted dates, writes baseline version N+1 with the reason "Change request #n: title" (`recordBaseline`, shared with `approveAndBaseline`/`rebaseline`), and marks the other pending requests. The earlier baselines are untouched (v1 compared equal in a test). `baseline.ts` was refactored for this: `assembleSnapshot` (pure), `recordBaseline` (takes the caller's transaction), `acknowledgementFrom`, `failOnBlockers`.
- **Needs refresh**: approving one request marks every other PENDING request of the project `needsRefresh`. The Changes tab shows the badge and no Approve button; the raiser (or an Org Admin, with edit rights) recomputes the impact with one click (`refreshChangeRequest`), after which it can be approved. Approving a flagged request throws `ChangeNeedsRefreshError` (a clear message, not a stale-hash error). The same state is set when someone tries to approve a request whose numbers moved for another reason (another baseline version, progress, a new day): the impact is recomputed on the server and compared (id-independent fingerprint). A refresh that can no longer apply (an activity it touches was removed or has started) stays flagged and says to withdraw it and raise a new one.
- **Rejected, withdrawn and approved requests are kept.** A database trigger (`change_request_no_update`) refuses any UPDATE of a request that is not PENDING; nothing in the app deletes one.
- **Mutation-checked** (remove the guard, a test fails): raise permission, sponsor-or-admin rule, the named-Project-Sponsor rule, no self-approval by default, the self-approval setting, the justification, the impact hash the approver was shown, readiness blockers, the missed-finish acknowledgement, the rejection reason, foreign request ids, raiser-only withdraw/refresh, marking other pending requests, stale-number detection, the removal rules (started work; standard items need both the removal guard and the plan validator removed), the database trigger, and the Needs-refresh flag (needs the flag check AND the conditional claim removed, because each covers the other; the unique baseline version is a third net). The conditional claim alone is redundant by design.
- **Tests**: 33 unit (`tests/unit/change/`), 25 integration (`tests/integration/change-control.test.ts`, including two approvals racing for one baseline version), 3 Playwright (`tests/e2e/change-control.spec.ts`: raise, PM cannot approve, admin approves, the other request needs a refresh, refresh, approve; reject and withdraw kept; the setting is offered and off). The setting's behaviour is covered by the integration tests only, because changing it in E2E would change the shared demo organization.

**Stakeholders, RACI and gate approvers in a request, and the sponsor access warning** (`src/lib/change/governance.ts`, extends section 1g; no migration)
- **New operations**: `ADD_STAKEHOLDER`, `UPDATE_STAKEHOLDER` (only the changed fields), `REMOVE_STAKEHOLDER`, `SET_RACI` (a role, or null to clear; Accountable moves, the previous one becomes Responsible), `SET_GATE_APPROVER`. They go through the same flow: impact view ("Stakeholders and RACI": counts, communication-plan rows that lose their stakeholder, a note when the sponsor identity changes), readiness check on approval, a new baseline version with the request as the reason, audit log (`ChangeRequest`, plus `StakeholderRegister` and `RaciMatrix` entries "via change request #n"). The stakeholder rules are the register's own (`stakeholderRowSchema`, quadrant derived with the org threshold at write time, a linked user must be in the organization).
- **Removal is blocked until reassigned in the same request** (end-state check, so the order of the changes does not matter): a stakeholder who still approves a gate, or who was the ONLY Accountable person on an activity, cannot be removed unless the request names another approver (`SET_GATE_APPROVER`) / another Accountable person (`SET_RACI`). The default RACI is deliberately not used for accountability: reassigning it is a decision. A missing Responsible person and the RACI of added activities are still completed from the default at approval, and listed. The message lists up to five items and a count.
- **Sponsor identity**: a change that adds, renames, relinks or removes the stakeholder named "Project Sponsor" changes who can approve requests. The impact view and the summary say so in plain words. The raiser still cannot approve their own request.
- **Sponsor access warning**: when the Project Sponsor stakeholder is linked to a user who is not the project owner, not an Org Admin and not a project member, the Changes tab shows a warning (they cannot open the project, so they cannot approve), with "Add sponsor as Viewer" for people who may manage members (`addSponsorAsViewer`, which uses `addMember`, so it is audited as a `ProjectMember` create). Others see the warning and where to ask.
- **Mutation-checked**: gate approver block, only-Accountable block, stakeholder ids must belong to THIS project, linked user in the organization, sponsor-change flag, register changes written at approval, quadrant derived (not from the request), the register audit, gate approvers saved, admin sponsors not reported, and manage-members rights for the sponsor fix (needs both the new check and `addMember`'s own removed).
- **Known**: a stakeholder who is Accountable on many activities needs one `SET_RACI` each, and a request holds at most 60 changes; a bulk "reassign everything of X to Y" operation would help and is not built. There is still no way to edit risks after a baseline.

**Projects list RAG** (`src/server/project-health.ts`, `src/lib/progress/health.ts`)
- The list shows the same RAG as each dashboard (hover for the reasons). `healthOf` and `trackedFromRows` are shared: `loadTracking` calls them too, so the two cannot drift. `loadProjectHealth` loads all listed projects in a handful of queries (activities, workstreams, the latest baseline's buffer and finish via one raw query, calendars and holidays) instead of a full dashboard load per project; `planFromRows` (wizard) and `prepare` (narrowed input type) were extracted for it. Only baselined projects get a value; every query is restricted to the actor's organization (mutation-checked).
- Tests (`tests/integration/project-health.test.ts`): the list equals the dashboard's RAG, SPI and reasons on four different days, after progress, for a missed finish, under changed thresholds; not baselined gives none; another organization gets none.

**Not done / known**
- Stakeholders and RACI can now change through a request (see above); risks and the communication plan cannot be edited after a baseline.
- A request cannot insert an activity in the middle of a sibling list, change owner roles, or move activities (drag-to-reschedule and constraints cover dates and lengths).
- Several pending requests that touch the same activity must be refreshed one after another; there is no merge.
- The sponsor must have project view access (a project member) to decide; a sponsor-linked user with no access cannot reach the request.
- Not run: live AI tests (none were requested).

## 1h. Phase 8: exports

**What exists** (`src/lib/exports/`, `src/server/exports.ts`, `src/app/api/projects/[projectId]/export/[format]/route.ts`, the Exports tab at `/projects/[id]/exports`)
- **One model, pure writers.** `loadExportModel(actor, projectId)` assembles a plain `ExportModel` (`model.ts`) through the SAME service functions the screens use (tracking, plan, stakeholders, RACI, risks, communication plan, change control, baseline readiness). `assembleExportModel` is pure. The writers take only the model: `excel/excel.ts`, `csv/csv.ts` (both from the shared tables in `tables.ts`), `pdf/plan-document.tsx` (react-pdf), `pptx/status-deck.ts` (pptxgenjs), `msproject-xml/msproject.ts`.
- **Permissions and tenants.** An export needs `project:export` on the project (every role that can view has it, so the check is a second line, not the first). The service functions that load the data enforce project access and organization scoping; a foreign, missing or inaccessible project is the same "not found" (HTTP 404 from the route). A signed-out request is sent to the login page by the proxy. Each successful export writes an `Export` audit entry (format, file name, size, baseline version; for the deck, whether the AI wrote the summary). A refused export writes nothing.
- **File names**: `<project name>_<export type>_<YYYY-MM-DD>_baseline-v<N>.<ext>` (`exportFileName`): letters, digits, spaces, dashes and underscores only (any language), spaces become dashes, 60 characters at most, `no-baseline` before the first baseline, the date is the clock's. Export types: `excel`, `plan` (PDF), `status-deck`, `msproject`, `csv-<table>`. The Content-Disposition has an ASCII fallback plus the exact UTF-8 name; responses are `no-store` and `nosniff`.
- **Excel**: About, WBS & Schedule, Stakeholders, RACI (a matrix), Risks, Communication Plan, Milestones, **Change Log**. The Change Log lists EVERY request (approved, rejected, withdrawn, pending) with a Status column, who raised and decided it, the baseline version it created, the finish shift, the self-approval justification and the missed-finish acknowledgement, because the workbook is the audit copy. Dates are real dates, numbers are numbers, headers are frozen with filters.
- **CSV**: one table per file (`?table=schedule|stakeholders|raci|risks|comms|milestones|changes`, default the schedule), UTF-8 with a byte order mark, CRLF.
- **Formula injection**: every TEXT value in a CSV or Excel file (cells and headers) goes through `safeText`: control characters are removed and a value starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading single quote. Numbers, dates and Yes/No are written as such and are not touched (a negative number stays a number). Tests use malicious activity, stakeholder, risk, request and communication-plan names and scan every cell of every sheet and CSV. (A leading quote shows as a visible apostrophe in the cell; that was the requested trade-off.)
- **PDF**: cover (logo when it is PNG or JPEG), charter summary, scope, WBS, schedule, Gantt snapshot (drawn from the same dates, paginated), stakeholders, RACI, risks, communication plan, and a **Change log of APPROVED requests only**. The cover and every footer show the baseline version and the export date.
- **PowerPoint**: eight slides (title, executive summary, RAG overview, milestone timeline, progress by workstream as a native chart, top risks, decisions needed, next steps). The first slide and every footer show the baseline version and the export date.
- **The deck's wording** (`statusSummary`, `src/lib/ai/capabilities/status-summary.ts`; schema `schema/status-summary.ts`, found automatically by the Gemini sanitizer tests; prompt `status-summary@1`; Mock fixture; live test added but not run). It goes through `runCapability` with a no-AI fallback (`templateStatusText`, only restating the facts). The model gets FACTS (`statusFacts`) and may only phrase them: a number or date in its text that is not a whole figure in the facts is rejected and re-prompted (then the template is used). If the AI cannot be used at all (rate limit, error) the deck is still produced from the facts and the audit entry says `summarySource: template`.
- **"Decisions needed" is built from facts, not AI**: pending change requests, open baseline blockers (`loadBaselineReadiness`), critical (red) risks with no owner, and gates that are past due and not done (`decisionFacts`). The AI may only rephrase each fact (by id); a phrasing replaces the fact's sentence only when it contains the fact's reference and every number in it, otherwise the fact's own sentence is shown. It cannot add, drop or reorder decisions. The facts are also in the speaker notes.
- **MS Project XML (MSPDI)**: the project's calendar as a base calendar (weekend days from the organization's calendar, Friday and Saturday by default, as non-working weekdays; 08:00-12:00 and 13:00-17:00 on working days; every holiday and blackout as a non-working exception), the project summary task, one summary task per workstream, then the activities with WBS code and outline level, working-day durations (8 hours each), milestones and gates with zero duration, dependencies with type (FF 0, FS 1, SF 2, SS 3) and lag in tenths of a minute (1 day = 4800, a lead is negative), "start no earlier than" as constraint type 4 with its date, and the latest baseline as Baseline 0. No task starts or finishes on a non-working day.
- **Tests**: unit (`tests/unit/exports/`: sanitizer and file names, tables, CSV read back with `csv-parse`, Excel read back with exceljs, MSPDI read back with fast-xml-parser, PDF read back with pdf.js, PPTX opened as a zip, facts, phrasing checks), integration (`tests/integration/exports.test.ts`: permissions, tenant isolation, audit, file names, content fidelity against the database for every format, the AI-unavailable deck), Playwright (`tests/e2e/exports.spec.ts`: every format downloaded from the Exports tab and opened with a parser; a viewer can download, a non-member gets 404 for the page and every file, a signed-out visitor goes to login). New dev dependencies, used only by tests: `csv-parse`, `fast-xml-parser`, `jszip`, `pdfjs-dist`.
- **Mutation-checked** (remove the guard, a test fails): formula escaping in each writer and for headers, the file-name cleaning, the table whitelist, the audit entry, the approved-only PDF change log, the baseline version and date on the PDF cover and footer and on the first slide, invented figures in the AI text (detection, whole-figure comparison, rejection), the phrasing checks (reference and numbers), and the fall-back when the AI summary fails. NOT distinguishable by any test: `assertProjectPermission(ctx, "project:export")`, because every role that can view can also export (it is a guard for a future role that can view but not export).

**Not done / known**
- **Arabic and right-to-left**: i18n is not wired (Phase 10). The writers take a text direction and all labels are English; no Arabic font is bundled, so Arabic text in a PDF or deck will not render correctly. The SPEC line "all exports respect the selected language and RTL" is NOT met yet (Phase 10 to-do).
- **Not opened in the real applications.** Nothing here ran Excel, PowerPoint, Adobe Reader or MS Project; the files are checked by parsers (exceljs, pdf.js, a zip reader, an XML parser). The MSPDI file follows the documented element order and numbering but has not been loaded into MS Project.
- A WebP logo is left off the PDF and the deck (the libraries draw PNG and JPEG).
- The PDF uses the built-in Latin fonts; characters outside them may not print. Table header rows are not repeated on continuation pages.
- MS Project: resources and assignments are not exported (the project does not model them); only the latest baseline is written (as Baseline 0).
- No live AI test was run (the status-summary live test exists and is skipped without a key).

## 1i. Event timeline (Timeline step asks for earliest start + event dates)

The old Timeline step asked for "start" and "finish", which was ambiguous: nobody knows up front how long the work takes. It now asks for three dates: the earliest day work can start (`Project.startDate`), and the event's start and finish (`eventStartDate`, `eventFinishDate`, migration `event_timeline`). The project finish is derived, never typed.

- **Engine** (`src/lib/scheduler/event.ts`, `schedule.ts`, `fit.ts`, `forecast.ts`): delivery leaves after Go-Live Approval carry an `eventPin` at the event start; protected closing items are pinned the day after the event ends. `applyEvent` computes the requested finish F* (where the schedule ends if preparation is ready exactly on time). `fitToWindow` ignores pins in pass 1 so contingency is sized on the work, not on the wait for a distant event; gates held by the event get no buffer. `eventStatus` reports `spareDays` (working days between Go-Live and the event; negative = late). Started/done work drops its pin.
- **Server** (`src/server/schedule.ts`): `timelineSchema` rules (dates come as a pair, event finish >= start, event start >= earliest start); `finishDate` stays null in event mode until the first baseline, which writes and freezes it (`recordBaseline`); tracking/health read the frozen value. The "extend" feasibility option becomes "Move the event later" (`moveEventToFit`, smallest move by binary search) and updates the event dates.
- **UI**: `timeline-step.tsx` (three date fields, plain-language summary), `schedule-step.tsx` (event-mode cards: Go-Live Approval, Event starts, Late by / Ready before the event, ...).
- **Legacy**: projects with a finish date and no event keep the old path unchanged.
- **Tests**: `tests/unit/scheduler/event.test.ts`, `tests/integration/event-timeline.test.ts` (18), `tests/e2e/schedule.spec.ts`. 11 guards mutation-checked by hand; the "smallest move" search is guarded (changing step or upper bound fails); only an unreachable lower-bound mutation survives.
- **Known limits**: built-in templates have no delivery activities, so the event then acts as the Go-Live deadline and closing anchor; an event starting on a non-working day holds delivery to the next working day; exports and the Gantt do not draw the event dates yet; event dates cannot be edited after a baseline (use a change request); a demo project's stored legacy dates must be re-entered as event dates.

## 1j. Timeline rules: fixed vs flexible date, no fixed date, latest safe start, execution days

Follow-up to 1i, from the user's timeline rules.

- **Fixed date by default.** `Project.eventFlexible` (off by default). "Move the event later" (the old "extend") is only offered, and only applicable, when it is on. A fixed date offers: start earlier, parallelize, reduce scope, add resources, remove the buffer. `optionsFor()` in `src/server/schedule.ts` is the one place that decides, used both to show and to apply an option.
- **Start earlier** is a new option (`start_earlier`, change kind `startDate`, `startEarlierChange` in `options.ts`): the smallest move of the earliest start (up to a year back) that fits, reported as a working day. Applying it moves `Project.startDate`; the risk note asks the user to confirm they can start earlier.
- **No fixed date** (`Project.noFixedDate`): the event dates are cleared, the schedule runs forward from the earliest start, the finish is calculated (`prepare`) and frozen at the first baseline like any derived finish. It always fits and offers no options.
- **Labels by project type** (`isEventProjectType`): event types (conference, training, campaign) are asked for event start and finish; every other type for one "Go-live / deadline date" (stored as a one-day event).
- **Latest safe start** (`latestSafeStart` in `scheduler/event.ts`, binary search over working days): shown on Step 5 (asked of the server after each save, `latestSafeStartAction`) and Step 6. States: ok / late ("already too late") / na (no fixed date).
- **Execution days.** `Activity.eventDay` (1-based number, never a date). `syncExecutionActivities` (`src/lib/plan/execution.ts`, pure) adds one "Execute Day N" ("Go-live day" for a single-day go-live of a non-event type) after Go-Live Approval when the plan has no delivery work of its own, removes days when the event gets shorter, and re-wires the closing items; `saveTimeline` runs it through `savePlan` (`trustEventDays`, server only). Like `standardKey`, `eventDay` belongs to the server: an editor payload can neither set nor strip it (mutation-checked on both layers). At most 60 days.
- **The one calendar exception.** `applyEvent` pins an execution day to its own day (`SchedActivity.eventPin` + `fixedDay`). The engine reports that exact calendar day even if it is a Friday, a Saturday or a holiday; such a day takes no room on the working-day line (zero duration there), so work after the event is not pushed back. Everything else follows the calendar; `tests/unit/scheduler/no-weekend.test.ts` allows exactly this exception (an execution activity may be off the calendar only on exactly its day) and still proves the rule for all other work, across four weekend patterns.
- **Gantt and exports.** The Gantt draws the event as a band row (`eventDays`; Step 6 and the tracking Gantt). Excel has a new Timeline sheet (also a CSV) and Event day / Fixed date columns; the PDF cover and charter summary name the event; MS Project XML adds an all-days-working "Event days" calendar and writes each execution day as Must Start On its date on that calendar. Baseline snapshots record the event (`window.event`).
- **Change requests can move the event after the baseline** (`SET_EVENT_DATES`): the form has a "Move the event" tab; the impact view shows the new finish; execution days are added or removed in the same request (a day with progress cannot be dropped); approval re-runs the readiness checks (a finish the plan can no longer meet needs a written acknowledgement), writes the new dates and finish on the project, audits it, and writes a new baseline version. One move per request.
- **Tests:** `tests/unit/plan/execution.test.ts`, `tests/unit/scheduler/event-days.test.ts`, `tests/unit/exports/event-dates.test.ts`, `tests/integration/event-modes.test.ts` (24), new E2E in `tests/e2e/schedule.spec.ts`. 17 guards mutation-checked by hand (fixed date not offered, apply uses the same rule, event day server-owned, own-day dates, zero-width weekend days, no-fixed clears dates, 60-day cap, link removal, own delivery work, latest start search, smallest start-earlier, one move per request, finish-before-start, start-before-earliest, nothing-to-move, progress blocks drop, approval writes dates). One guard ("start earlier must be earlier than the stored start") is defensive only: the server re-computes options itself, so no client input reaches it.
- **Test-suite stability** (found while running CI): the 500-plan test and the integration hooks had fixed timeouts that failed under load (now 60 s), and local Playwright runs with 2 workers and 1 retry.
- **Known limits:** the built-in templates still have no delivery activities of their own (they get "Execute Day N" at the timeline step, not at generation); the status deck does not show the event; an execution day that lands on a non-working day is still a one-day task with zero width on the working-day line, so its float is measured on the next working day.

## 1k. Fixes after reviewing the demo project's exports

The user reviewed the PDF, Excel, PPTX and MS Project exports of "Annual Partner Conference (demo)". Root cause, fix and test for each:

1. **Event days split across a weekend (Execute Day 1 = Thu, Day 2 = Sun).** Root cause: the model's "Execute Day 2" was chained after "Day 1" by a finish-to-start link, and an event with no dates had no consecutive-days rule, so the working calendar jumped the weekend. Fix: `adoptExecutionDays` marks "Execute Day N" a model wrote with its day number (like the ones we add), `normalizeExecutionLinks` removes the links between execution days (each waits for the set-up; the tear-down and closers wait for all), and `deriveEvent` (`scheduler/event.ts`) places the whole block on consecutive calendar days starting at the earliest day the first one can begin, checked against the schedule it really produces (the contingency moves when pins are applied, so it iterates). It runs for "no fixed date" and for older finish-date projects; the days may fall on Fri/Sat/holidays, the same single exception as in fixed mode. In no-fixed mode the plan keeps its execution days (the event's length is part of the plan). Other delivery work (set-up, tear-down) is placed by its links to those days, not pinned to the event start. Tests: `tests/unit/scheduler/event-block.test.ts` (sweeps 3 weekend patterns x 6 lengths x 21 starts, 150 random plans), `tests/integration/demo-review.test.ts`.
2. **Baselined with no event dates and no "No fixed date".** New blocker `NO_EVENT_DATES` (`readiness.ts`, fed from `assess` in `server/baseline.ts`): an event-type project needs event dates or an explicit No fixed date; other types are not asked. Step 5 shows a "Set your event dates" prompt (`set-dates-prompt`) to an older project that has only a finish date.
3. **Finish mismatch (last activity 02-23, PDF/Excel/PPTX 02-25, MS Project 02-23).** Root cause: 2 working days of contingency are carried at the END of the project (what the gates' float did not absorb), so the projected finish is 2 days after the last activity; the exports quoted the projected finish but MS Project ended at the last activity. Fix: `BufferView` (`src/lib/progress/buffer.ts`) is computed for the forecast and the baseline and shown in every export: a "Project contingency buffer" line in the Excel/CSV schedule and Timeline sheet, a task in the MS Project file (so it ends on the same finish), a row and a sentence in the PDF, a row on the deck's RAG slide. Every export reports the same finish; `tests/unit/exports/consistency.test.ts` parses all five and compares.
4. **Duplicate closure items.** Root cause: the prompt names the closing artifact "Formal Closure/Sign-off"; a model flagged that item as a GATE, and artifacts never adopt gates, so `ensureStandardItems` added both "Formal Closure & Handover" and "Closure Sign-off" (and a second "Project Management" workstream) next to it. Not the execution-day logic, the template fallback or a migration. Fix: aliases for the closure gate, and missing standard items join the workstream that already holds most of the model's standard items. Test: `tests/unit/plan/standard-once.test.ts` (each standard item and gate exactly once, by key and by name, for every template, with execution days, and for the real shapes).
5. **Default RACI.** The Sponsor is neither Responsible nor (when anyone senior is in the register) Accountable for ordinary work: the Project Manager is Responsible, a "manage closely" stakeholder other than the Sponsor is Accountable, the Sponsor only as a last resort; gates and the charter keep the Sponsor Accountable (`accountableCandidates`, `isApprovalLevel`). `applyOwnerPolicy` resets a model's matrix where it breaks this. Step 4 lists the plan's owner roles missing from the register and "Add missing owner roles as stakeholders" adds them in one click (`addMissingOwnerRoles`: needs edit rights, this project only, never duplicates).
6. **Warnings.** `Readiness.warnings` (empty risk register, empty communication plan, no charter budget, no deliverables) are shown in Step 7 and never block. The deck says "Risk register is empty" for an empty register (and "all N risks are closed" otherwise), and the facts carry `riskRegister`.
7. **Clean-up.** `reduceTransitive` (`src/lib/plan/reduce.ts`) drops finish-to-start links that a path already implies (lag-aware; SS/FF/SF and leads untouched) when an AI or template plan is saved; 500 random plans and all templates schedule identically before and after. Change Control and Status Reporting are level-of-effort (`SchedActivity.spanTo`, set by `RUN_UNTIL_CLOSURE_KEYS`): they start after Plan Approval and end where the closure gate is reached, are never critical, never delay anything, and a done one stays where it happened.
8. **Progress by workstream at 0%.** The slide has its chart (every workstream named, values 0) plus a line "No work has started yet". Tested.

- **Mutation checks:** 26 guards broken by hand, all caught. Two of the survivors were equivalent or redundant (the first estimate of the block start is also reached by the loop that follows it); the others got new tests.
- **Test changes the new blocker forced:** the baseline integration and E2E projects use a non-event type, so a plain finish date still baselines.
- **Known limits:** the demo project's stored plan still has its old duplicate closure items (a baselined plan is changed through a change request); the Step 4 suggestion adds roles with default scores (power 3, interest 4) for the user to adjust.

## 1l. Late fixed-date events, clean-up of old plans, exports/ folder

1. **A fixed event the preparation cannot be ready for no longer hides the conflict.** Execute Day N stays pinned to the event's days (`fixedDay`), but in the backward pass an execution day is also a DEADLINE for what it waits for (`schedule.ts`: `ls = min(ls, indexOnOrAfter(fixedDay))`). When the preparation cannot finish in time the float of the event days and of everything leading to them (the set-up chain back to Go-Live Approval and the preparation before it) is negative; nothing else is. `preparationLateness` (`scheduler/event.ts`) gives the number the screens quote: working days Event Day 1 really starts after its own day.
   - **Gantt (Step 6 and the tracking chart):** rows with negative float are dark red with a warning mark in the name, a tooltip line, and a legend entry "At risk (negative float)" (`GanttRow.atRisk`, `ScheduleRow.atRisk`, `TrackedRow.atRisk`).
   - **Step 6:** a red banner "Event at risk: preparation finishes N working days after Event Day 1" (`event-at-risk`) above the usual warning and options. With "Event date is flexible" ticked the option is "Move the event later", described as the earliest date that fits (`moveEventToFit`).
   - **Red, never green:** `ragStatus` is RED when the forecast finish is after the requested finish (a project baselined late stays so until fixed) and now also when `eventAtRiskDays > 0`; the dashboard, the projects list, the PDF, the Excel About sheet and the deck all read the same value. A `PLAN_LATE` decision fact (`decisionFacts`) puts it on the deck's "Decisions needed" slide. Tests: `tests/unit/scheduler/event-late.test.ts`, `tests/integration/late-event.test.ts` (baselines late, then reads the dashboard, list, PDF, Excel and PPTX), E2E in `schedule.spec.ts`.
2. **Clean up standard items** (`src/lib/plan/cleanup.ts`, pure; `cleanUpPlanStandardItems` in `server/wizard.ts`; button on Step 3, only when it would change something). It merges duplicate standard items and gates using the SAME matcher as new plans (the copy that carries the key is kept; what waited for a copy waits for the kept one; what the copy waited for is added unless it would make a loop), moves standard items out of a separate "Project Management" workstream into the workstream that holds the others, and removes that workstream when it is empty. Only while the project can still be edited (a baselined plan changes through a change request); audited as `PlanCleanup`. The seed's "Annual Partner Conference (demo)" now comes with the built-in event template plan (`demoPlan`, which throws if it ever has a duplicate), in planning at Step 4. The demo project already in a database (baselined, from before) is not changed by this; re-seeding wipes the demo organization.
3. **`exports/`** is a gitignored folder in the project for files written while reviewing a project (`tests/unit/repo-hygiene.test.ts` checks the ignore line).

- **Mutation checks:** 12 guards broken by hand, 11 caught. The survivor ("clean-up only while the plan can be edited") is equivalent: `savePlan` repeats the same check.
- **Known limits:** a late event's execution days keep the event's dates while the work before them is shown later (that is the point: the conflict is the negative float, the red bars and the banner); the clean-up does not try to guess which of two differently named gates is "the" closing gate beyond the alias list.

## 1m. Fixed-date feasibility wording, no finish target, template delivery after Go-Live

1. **Two different problems, never mixed (`src/lib/progress/feasibility-text.ts`, shared by Step 5, Step 6, dashboard, readiness and every export).** The scheduler also builds a `bare` schedule (event pins kept, no contingency). `Feasibility.bareFits/preparationLateDays/contingencyDays/contingencyShortDays/spareDays` come from it (`contingencyNumbers` in `fit.ts`).
   - **RED:** preparation (Go-Live Approval) finishes after Event Day 1: "Event at risk: preparation finishes N working days after Event Day 1."
   - **AMBER:** preparation in time but the contingency does not fully fit: "Ready in time with N working days to spare, but the contingency needs M. Short by K." Options include "Reduce contingency to fit" (`reduce_contingency`); "extend" is offered only when the date is flexible.
   - **Latest safe start is a pair** (`LatestSafeStarts`): without contingency, and with full contingency. "Already too late" appears only when the first has passed.
   - **Baseline:** for a project with event dates only a RED plan needs a written reason (`ScheduleReadiness.fixedDate`, `MISSED_FINISH` with the event-at-risk text). AMBER is the warning `CONTINGENCY_SHORT` and baselines without one. Other projects keep the old missed-finish rule.
2. **A fixed-date project has no finish target.** The "Mon 8 Feb" the first test run showed was F*, the derived requested finish (event end + closing work + lessons + closure gate if preparation took no time). It is only an internal measuring stick. The dashboard, projects list, health/RAG and exports no longer compare the forecast with it (`requestedFinish` is null in fixed mode; the PDF, Excel and deck omit the row); the finish is only calculated.
3. **Built-in templates:** delivery work and post-delivery closing work now wait for Go-Live Approval, and the closure gate waits for them. The event template's "Run the event" is Execute Day 1 / Execute Day 2 (`eventDay`); post-event survey and supplier settlement come after the last event day. `GO_LIVE_RULES` lists each type; `tests/unit/plan/templates-go-live.test.ts` checks all 13 (delivery after Go-Live, nothing named like delivery before it, closing work before the closure gate, valid plan, scheduled order).
- **Tests:** `tests/unit/baseline/readiness-fixed-date.test.ts` (wording, RED vs AMBER, readiness, RAG). Mutation-checked: removing the late-preparation requirement or the fixed-date branch each fails a test.

## 1n. Fixed-date "needed vs available" counts the preparation only

- **What the old 80 / 80 measured:** `requiredDays` (critical path 67 + contingency 7 + the work after the event) against `windowDays` (earliest start to the CALCULATED finish). It included closing, survey and settlement after the event, so it said nothing about whether the preparation fits before Event Day 1.
- **Now, with a fixed event** (`Feasibility.preparation`, `preparationDays` in `src/lib/scheduler/fit.ts`): needed = working days up to Go-Live Approval (the start of Event Day 1 when the event's pins are ignored); needed with contingency = needed + contingency M; available = working days from the earliest start to the day before Event Day 1. `bareFits`, `preparationLateDays`, `spareDays`, `contingencyShortDays` and `fits/slackDays/shortfallDays` are all derived from these three numbers (spare = available - needed; short = max(0, M - spare)), so the red and amber messages and the numbers shown cannot disagree. Other projects keep the whole-window rule (`preparation` is null).
- **One sentence everywhere** (`preparationCountText`, `PREPARATION_COUNT_EXPLAINED` in `feasibility-text.ts`): Step 5 (beside the latest safe starts, `SafeStartInfo` from `loadLatestSafeStart`), Step 6 (two stats and the sentence), dashboard (`metrics.preparation`), Excel About sheet, Timeline sheet/CSV, PDF charter summary, status deck.
- **Superseded by 1o:** the contingency used to be a share of the whole critical path; for a fixed event it is now a share of the preparation.
- **Tests:** `tests/unit/scheduler/preparation-count.test.ts` (the two pairs can differ; closing work does not move needed/available; amber and red derived from them), `tests/unit/exports/consistency.test.ts` (same numbers in Excel, CSV, PDF, deck). Mutation-checked: counting the whole project as "needed", or shifting "available" by a day, each fails tests.

## 1o. Contingency of a fixed event is a share of the preparation; GREEN wording

- **Rule:** for a fixed-date event project (`preparation` set; `FitInput.noPreparationCount` unset) the contingency is `bufferPct` of the PREPARATION critical path (the start of the first event day with the event's pins ignored, `preparationLength` in `fit.ts`), rounded up. Work after the event no longer changes the contingency, the spare days or the RAG. Other project types and "no fixed date" keep `bufferPct` of the whole critical path. `Feasibility.criticalPathDays` still reports the whole critical path (display only).
- **Baselined projects are not recomputed:** after the first baseline the contingency comes from the frozen buffer in the snapshot (`frozenBuffer`), so a baseline made under the old rule keeps its numbers (the baselined "test run 2" was not touched).
- **GREEN wording** (`readyInTimeText`, part of `preparationCountText`): "Ready in time: 13 working days spare, 6 after contingency." (spare before and after the contingency). Null for late (RED) and contingency-short (AMBER), which keep their own sentences. Shown wherever the preparation sentence is: Step 5, Step 6 (also in the "Ready with" stat), dashboard, Excel About and Timeline sheet/CSV, PDF, deck.
- **Tests:** `tests/unit/scheduler/preparation-count.test.ts` (lengthening post-event work leaves contingency, spare, short and state unchanged; contingency = buffer % of the preparation; the old rule with `noPreparationCount`), `tests/unit/baseline/readiness-fixed-date.test.ts` (GREEN wording). Mutation-checked: computing the contingency on the whole critical path fails the closing-work test.

## 1p. Export review: the test clock, Excel text WBS, wording, Mock text, real names, PDF RACI

1. **Clock.** The exports of "test run 2" said 2027-04-12 because the server on port 3000 was running with the E2E clock: `APP_FIXED_TODAY` (set for the Playwright dev server) was honoured by every server. (My own re-exports from a script were dated correctly; the files you opened came from the server.) Now `src/lib/clock.ts` honours `APP_FIXED_TODAY` ONLY in test mode (`APP_E2E=1`, set only in `playwright.config.ts`, or under Vitest) and never when `NODE_ENV=production`; `fixToday`/`setClock` throw outside test mode. A stray `APP_FIXED_TODAY` is ignored and the app layout shows a red banner ("APP_FIXED_TODAY=... is set but is ignored", `strayFixedClock()`). Test: `tests/unit/clock-guard.test.ts` (mutation-checked: honouring the variable without the test-mode check fails two tests). Never start the dev server by hand with `APP_FIXED_TODAY`.
2. **Excel WBS stays text:** the WBS column (`code`) is written as a string with number format `@` on every sheet (WBS, RACI, milestones, ...). Test with 1.10 and 2.10 (`polish.test.ts`). A CSV opened in Excel can still turn 1.10 into 1.1 (CSV has no types); use the Excel export.
3. **Timeline sheet/CSV:** no "Requested finish" row for a fixed-date event (its finish is only calculated).
4. **Contingency wording:** `BufferView.of` is "preparation path" for a fixed-date event ("10% of the preparation path", `bufferText`, Step 6), "critical path" otherwise.
5. **No Mock text in exports:** `statusSummary` returns the deterministic template (`templateStatusText` and facts-only decisions) when the provider is MOCK or any text contains the word mock (`hasMockText`). Integration test in `tests/integration/exports.test.ts` (mutation-checked).
6. **Decisions slide:** pending re-plan drift is `REPLAN_CONFIRM`, "Re-plan needs confirming: ...", no longer "Baseline blocker". Other blockers keep the old wording.
7. **Real names:** the charter's project manager is the project owner's name (`meta.projectManager`; PDF charter, Excel About). A model answer of "Role" as a stakeholder's role title is replaced by the stakeholder's name (`realRoleTitle`). The literal "Role" in "test run 2" was in the data my throwaway script wrote (it saved placeholder stakeholders and called only `generateRaci`), so it also has NO risks and NO communication plan: the script skipped the Step 7 generation of risks and communication plan. The project is baselined and was not touched.
8. **PDF RACI:** long stakeholder names get a unique short code with a legend under the matrix (`src/lib/exports/raci-layout.ts`: `raciHeaders`), and pages are balanced (`balancedPages`: 31 rows are 16 + 15), never a single orphan row.

## 1q. Screen review: dev overlay, requested finish, empty risk register, enum labels, "due in the next 7 days"

1. **Dev overlay "1 Issue".** Reproduced: the app opened as `http://127.0.0.1:3000` (not `localhost`) makes the Next 16 dev server block its own `/_next/hmr` socket ("Blocked cross-origin request to Next.js dev resource", seen in the server log). That is the overlay issue. Fix: `allowedDevOrigins: ["127.0.0.1"]` in `next.config.ts` (dev only). On `localhost` the pane showed no React error, hydration warning or overlay badge; the HMR socket errors in the browser console there come from the embedded pane and from restarting the server, not from the app. Test: `tests/unit/next-config.test.ts`. **The second, real cause (found in the Playwright server log):** `next-themes` renders an inline `<script>` from a client component, and React 19 logs "Encountered a script tag while rendering React component" as a console error on every page load, which the dev overlay counts as "1 Issue". `next-themes` is removed; `src/components/theme-provider.tsx` + `src/lib/theme.ts` keep the same behaviour (`theme` in localStorage, `dark` class on `<html>`, system default) and the no-flash script is added with `next/script` (`beforeInteractive`) in the root layout (a raw `<script>` in JSX, even from a server component, still logs the error; checked in the browser: no console error after the change). Test `tests/unit/theme.test.ts` fails if any client component renders a `<script>` (mutation-checked). If the overlay shows anything else on your machine, send its text.
2. **No "requested finish" for a fixed-date event, anywhere on screen.** History (`targetText`: "event Thu 4 Feb 2027 to Fri 5 Feb 2027"; `BaselineInfo.event` from the snapshot's `window.event`), the change-request impact (`ChangeImpact.event`, set for a move and for every other change; the impact fingerprint does not include it, so pending requests are not flagged), the missed-finish acknowledgement text on a change request and on a baseline, the Gantt drag review (`RescheduleView.after.fixedEvent`), and the schedule conflicts (`detectConflicts`: the same event-at-risk / contingency-short sentences, `fixedDateProblemText`; "cannot be finished in time for the event"). Projects without an event keep the requested-finish wording. Impacts stored before this change read `event: null` and keep the old wording until refreshed.
3. **Risk register wording.** `TrackingView.riskCount` is every risk in the register. No risks at all: "Risk register is empty."; risks that are all closed: "No open risks: all N risks in the register are closed." (`noRisksText`). The deck already said this.
4. **Readable enum labels.** `src/lib/labels.ts` has a typed label map for each database enum (roles, project status, change status, AI capability and provider, dependency type, schedule basis, template visibility, audit action) plus `humanize`/`labelOf` as the fallback, so a value is never shown raw. Used in the header ("Priya Manager (Project Manager)"), the project status badge and filter, the team page and admin users role pickers, the AI admin pricing table/usage/caps, and the exports' project status (`ExportMeta.statusLabel`: PDF, Excel, deck facts). `tests/unit/labels.test.ts` checks every value of every enum against `@prisma/client`. Risk, stakeholder, RACI, activity-status and project-type labels already existed (`risks/model`, `stakeholders/model`, `progress/rules`, `plan/project-types`).
5. **"Due this week" is now "Due in the next 7 days".** Chosen over a working-week basis because the list is a rolling window (today and the six days after it) and a week-based list would be empty on the last working day, when the next days matter most, and would depend on which days each calendar treats as the weekend. The heading, empty text and the window length share one constant (`DUE_WINDOW_DAYS`, `DUE_WINDOW_LABEL`, `DUE_WINDOW_EMPTY` in `progress/metrics.ts`); My tasks uses the same constant (it had its own hard-coded 6).
6. **Tests and mutation checks.** `tests/unit/progress/screen-wording.test.tsx` (target text, conflict wording for late and contingency-short events, the impact view rendered for an event and without one, risk wording, the window) and `tests/integration/event-modes.test.ts` ("screens for a fixed-date event": baseline history event, change impact event for a move and for another change, risk count with open, all closed and no risks). Each guard was mutation-checked once by hand: `detectConflicts` ignoring the event, `noRisksText` empty case, `targetText` ignoring the event, the due window off by one, the impact view ignoring the event, a raw label, history event dropped, risk count of open risks only, impact event for non-move changes.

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
5. **`gantt-task-react` is only verified for what we use.** It works on React 19.3 here (section 1d) but declares a React 18 peer dependency; re-check when upgrading React or the library.

**Known defects in committed code**
6. **Embedded Postgres does not auto-start.** `npm run db:local` must be running for integration and E2E tests (it is stopped at the end of each session).
7. **`@auth/prisma-adapter` is installed but unused** (JWT sessions). The `Account`, `Session` and `VerificationToken` tables exist but are never written.
8. **Seed holidays are made-up placeholder dates.**
9. **No keyboard test for the WBS drag** (the pointer drag is covered).
10. **Rate limiter is in-memory.** Fine for one instance; swap the store for several (see section 1a).
11. **Logo is stored as a data URL in the database column** (max 150 KB). Fine for V1; move to object storage if logos get larger or are needed in exports at scale.
12. **Playwright E2E and the dev server share the demo org.** The admin E2E test restores the settings it changes and deletes the orgs it creates, but a crash mid-test could leave the demo threshold at 5 or a leftover org; re-seeding fixes the demo org.

**Phase 10 to-do**
- Gantt: "Show meetings" toggle (off by default) overlaying comm-plan recurring meetings as small markers with tooltips, same working-day dates as the Communication tab, setting remembered per user.
- Gantt: weekend/holiday shading overlay (the library has none; build a custom overlay).
- Per-workstream buffer (SPEC section 3, Step 5); only a project-level buffer exists today.
- Gantt Today marker as a vertical line instead of a row.
- Gantt drag released over the task list leaves the drag waiting; cancel it cleanly.
- Arabic/RTL exports: bundle an Arabic font for PDF and PPTX, translate export labels, right-to-left layout.
- Reset demo data command that rebuilds the demo projects clean without wiping other orgs/projects.

**Phase 7 follow-ups**
- (Done: change control and the projects-list RAG, section 1g.)
- The Gantt today marker is a row, not a vertical line; the chart is not keyboard-operable (the activity panel is the alternative); Step 6 stays read-only.
- Weekend and holiday shading, the "Show meetings" toggle and the per-workstream buffer are in the Phase 10 to-do above.
- Risk and RACI are only snapshotted at baseline time; there is no later comparison of them in the History tab.

**Phase 6 follow-ups**
- Real-model output for RACI, risks and communication plans is untried (section 1e); expect a first-contact surprise like the Gemini one in section 1b.
- The baseline must refuse a RACI with violations (`validateRaci`); Phase 7 owns that.
- Step 7's "Milestones and Gates" tab is not built; the RACI grid is not virtualised; risk owners are roles, not people.
- An empty new risk or comm item fails validation until its required fields are filled; the tab shows "Not saved" until then.

**Phase 5 follow-ups**
- The `estimateFeasibility` AI capability, per-workstream buffer, chart weekend shading and drag-to-reschedule are not built (section 1d).
- The demo organization's seeded holidays are made-up dates (2027-02-22, 2027-05-17, 2027-09-23): they land inside some test windows, which is why browser tests check dates against the calendar rather than hard-coded totals.
- The Gantt SVG is not keyboard-navigable; the list beside it carries every date as text.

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

## 6. What Phase 9 should start with

Phase 9 scope (spec): the template library. The 13 built-in templates are in `src/lib/plan/templates/` (they are also the no-AI fallback and must stay that way); the schema already has a `Template` model, and the permissions `org:manage_templates` and `template:use` exist. Read SPEC.md for the screen (My Tasks, Template Library) before designing.

**Before writing code**
1. Run `npm run ci` on a clean checkout and confirm it is green (start `npm run db:local` first).
2. Run `npm run test:live` once if a real key is available. None of the stakeholder, RACI, risk, comm-plan or status-summary schemas, nor the `generate-wbs@3` prompt, has been run against a real model.

**What Phase 8 leaves ready**
- `ExportModel` is the single plain view of a project; a "save as template" feature can start from `loadPlan` and the plan model rather than from exports.
- Exports are tenant-scoped and audited; any new export format should go through `createExport` in `src/server/exports.ts`.

**Things left for later phases**
- Phase 10 owns Arabic/RTL (including the export fonts and labels, see the Phase 10 to-do in section 4), the Gantt shading and "Show meetings" toggle, the per-workstream buffer, and the full-flow E2E (wizard to baseline to progress to export; each part has its own E2E today).

## 7. Decisions (resolved)

1. **Real-AI trial:** yes; the user puts a key in their own `.env`. Never ask for keys in chat, never commit `.env`.
2. **Quadrant threshold:** "high" = 4 or above, as an Org Admin setting (default 4, range 2-5).
3. **Live provider tests:** minimal `npm run test:live` added now; full coverage stays in Phase 10.
4. **Rate limiting:** single instance for V1, behind a store interface so Redis can be added without changing callers.
5. **Gantt drag (Phase 7):** moving a bar sets a "start no earlier than" constraint, resizing changes the length in working days; dropped dates snap to the nearest working day; a drag that would break a link is never applied silently: it is shown in the diff as a conflict and cannot be confirmed; the constraint is stored and visible/removable in the activity editor.
6. **Missed finish at baseline (Phase 7):** allowed only with a written acknowledgement reason, saved in the baseline and audit-logged. RACI violations, missing gate approvers, scheduling conflicts and a missing schedule can never be acknowledged; they must be fixed.
7. **Clock (Phase 7):** "today" is injectable (`src/lib/clock.ts`) so SPI, overdue lists, RAG and the Gantt today marker are deterministic in tests.
8. **Export file names (Phase 8):** `<project name>_<export type>_<YYYY-MM-DD>_baseline-v<N>.<ext>`, unsafe characters removed; the baseline version and the export date are also on the PDF cover and the first slide of the deck.
9. **Formula injection (Phase 8):** every text cell in CSV and Excel that starts with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with a single quote.
10. **Change log in exports (Phase 8):** the PDF shows approved requests only; the Excel Change Log lists all of them with a Status column, as the audit copy.
11. **Decisions slide (Phase 8):** built from facts (pending change requests, open baseline blockers, red risks without an owner, overdue gates); the AI may only phrase them.
