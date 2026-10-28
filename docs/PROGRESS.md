# PMO Planner: Progress Log

Status as of commit `a22d66e` (end of Phase 3). Phases 0 to 3 are complete. Phase 4 is next.
For architecture and conventions read `CLAUDE.md`; this file is the project history, open issues and next steps.

## 1. Summary

| Phase | Commit | Scope | Status |
|---|---|---|---|
| 0 | `0e0b8d5` | Scaffolding, Docker, Prisma schema, lint/format, CI script | Done |
| 1 | `1fbdb20` | Auth, RBAC, tenant isolation, audit log, seed | Done |
| 2 | `16bb6fc` | Provider-agnostic AI layer, orchestrator, Admin AI settings | Done |
| 3 | `a22d66e` | Wizard Steps 1-3, WBS editor, 13 templates, PMBOK enforcement | Done |
| 4-10 | n/a | Stakeholders, scheduler/Gantt, RACI/risks, baseline/tracking, exports, templates, i18n/E2E | Not started |

Phase 2 was amended after its first commit (to remove a stray `.dev.log`), so its hash is `16bb6fc`, not the `e73ad5c` quoted earlier in chat. The Phase 1 commit still contains that `.dev.log` in history; harmless, `*.log` is now gitignored.

**Test status at `a22d66e`** (last full `npm run ci`, all green):
- 302 unit tests passed, 2 skipped (9 files)
- 64 integration tests passed against a real PostgreSQL (3 files)
- 3 Playwright tests passed in real Chromium
- typecheck, ESLint, Prettier, the hardcoded-model guard, `prisma validate` and `next build` all pass

Tests added per phase: Phase 1 = 21 unit + 18 integration; Phase 2 = 112 unit (+2 skipped) + 20 integration; Phase 3 = 169 unit + 26 integration + 2 E2E. The third Playwright test is the Phase 0 smoke test.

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

Ordered roughly by how likely they are to bite.

**Probably broken, unverified**
1. **Docker image does not apply migrations.** The `Dockerfile` `CMD` only runs `node server.js`, and nothing runs `prisma migrate deploy`. A fresh `docker compose up` will start the app against an empty database. Needs a migrate step (entrypoint script or compose one-shot service). The Dockerfile and compose file have never been run.
2. **`NEXTAUTH_URL` vs `AUTH_URL`.** `.env.example` and compose use `NEXTAUTH_URL`; Auth.js v5 reads `AUTH_URL` (my local `.env` uses `AUTH_URL`). `trustHost: true` is set so it may work anyway, but it has not been tested with the documented variable.
3. **Bedrock adapter has never made a real call.** Only its constructor/region checks are tested; there is no fake server for the AWS protocol.
4. **The other adapters were tested against my fake server**, which copies the OpenAI, Anthropic and Gemini wire formats. That is not a live call. No real provider has been exercised.
5. **Real AI output quality is unknown.** All wizard runs used the Mock provider, so the WBS prompt has never produced real model output.
6. **`gantt-task-react` has never been rendered.** It is installed but unused until Phase 5, and it declares a React 18 peer dependency. It may not work on React 19; check first thing in Phase 5.

**Known defects in committed code**
7. **`.env.example` mentions `npm run test:live`, which does not exist.** The optional live per-provider tests (spec section 4.3) were never written. Remove the line or implement them.
8. **`savePlan` does not require standard items to exist.** `src/server/wizard.ts` calls `validatePlan(trusted, ownAct.size ? [] : [])`, a dead expression that is always `[]`. Existing standard items cannot be deleted, but a project that has none could be saved without them via the API. Generation always adds them, so the UI path is safe.
9. **Playwright runs leave data behind.** `tests/e2e/wizard.spec.ts` creates a project named `E2E Conference <timestamp>` in the demo org on every run and never deletes it. Re-seeding wipes it. I could not count how many exist because the DB was not running when I checked.
10. **Embedded Postgres does not auto-start and was stopped** when I last checked (nothing listening on 54329). `npm run ci` steps 7 and 8 fail without it.
11. **`@auth/prisma-adapter` is installed but unused** (JWT sessions). The `Account`, `Session` and `VerificationToken` tables exist but are never written.
12. **Seed holidays are made-up placeholder dates.**
13. **Coverage config omits `src/lib/plan/`**, the most heavily tested module. `include` only lists scheduler, ai and crypto.
14. **No browser test for the drag gesture.** The move logic is unit-tested; the dnd-kit gesture itself is not.

**Security/hardening not done**
15. No login rate limiting or account lockout, no email verification, no password reset (needs an email provider decision).
16. Demo seed password `Demo1234!` is public in the repo.

**Spec items not yet built (not assigned to a phase)**
- Org onboarding with the skippable "connect an AI provider" step.
- Light/dark mode toggle. `next-themes` is installed but no `ThemeProvider` is mounted.
- Projects list filters, status and RAG.
- My Tasks screen, branding/logo upload, ProjectMember (Team tab) management UI.
- "Regenerate with..." per-generation provider picker. The API and orchestrator support it; there is no UI control.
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

## 6. What Phase 4 should start with

Phase 4 scope (spec): stakeholder library, AI suggestions, power/interest grid, wizard Step 4.

**Before writing code**
1. Run the baseline above and confirm `npm run ci` is green on a clean checkout.
2. Settle the open decision (below) on the real-AI trial.
3. Decide the quadrant thresholds (below).

**Build order**
1. **Pure logic first, with unit tests** in `src/lib/stakeholders/`: quadrant from power/interest as a deterministic function (never the AI), validation (power and interest are integers 1-5), and mapping of the AI/library output to `Stakeholder` rows. The AI may suggest a quadrant, but the stored value is always recomputed from power and interest.
2. **Stakeholder library admin** (`StakeholderLibraryEntry` model and the 19 seeded entries already exist): CRUD page under `/admin`, permission `org:manage_library` (already defined), audit-logged, tenant-scoped.
3. **`suggestStakeholders` capability**, using `runCapability` (never call a provider directly). `ProjectContext.stakeholderLibrary` already exists for passing library roles. Output schema uses `.nullable()`. Add a type/scale-aware template fallback (Board for Enterprise, Regulators where relevant) and register a Mock fixture in `capabilities/fixtures.ts`. Library entries first, then private-sector defaults.
4. **Service layer** in `src/server/` taking an `Actor`, reusing `loadProjectAccess` and the wizard's DRAFT/PLANNING guard. Treat client-supplied ids as untrusted, as `savePlan` does.
5. **Step 4 UI**: accept/edit/remove/add stakeholders, map to a real user (`linkedUserId` has no Prisma relation yet; add one or validate it is in the same org), engagement strategy and concerns. Replace the placeholder branch in `src/app/(app)/projects/[projectId]/wizard/[step]/page.tsx`, and have Step 3 "Next" already navigate there.
6. **Power/interest 2x2 grid** with draggable stakeholders that update the register (reuse `@dnd-kit`). Add a keyboard path and a browser test this time.
7. **Isolation and mutation tests** like Phase 3: another org cannot read or edit stakeholders; each guard removed makes a test fail.

**Design notes for later phases**
- Phase 5 gates need "an approver from the stakeholders", and Phase 6 RACI needs stakeholders as columns. `PlanActivity.ownerRole` is free text; consider matching it to `Stakeholder.roleTitle` so owners resolve to stakeholders.
- Add `src/lib/plan/**` to the coverage `include` while you are in `vitest.config.mts`.

**Cheap cleanups to fold into Phase 4**
- Fix issue 1 (Docker migrations) and issue 7 (`test:live` line), and make the E2E test delete the project it creates.

## 7. Open decisions for you

1. **Real-AI trial.** Give me a key for any provider (env vars are fine) and I will run the real WBS prompt once to check quality before Phase 4 builds on it. Otherwise AI quality is tested in Phase 10.
2. **Quadrant thresholds.** On a 1-5 scale I propose "high" means 3 or above (moderate counts as high, the conservative choice for a PM), as a single named constant. The alternative is 4 or above. Which do you want?
3. **Live provider tests.** Add the optional per-provider live tests now, or in Phase 10?
4. **Rate limiting scope.** Are you deploying a single instance? If not, I will add a shared store (Redis) for the AI rate limiter.
