# Project: PMO Planner — AI-Assisted Project Planning Web App

## Your role
You are a senior full-stack engineer and PMI-certified (PMP) solution architect. Build a production-quality, multi-user web application that helps **Project Managers in private-sector organizations** turn a task or event description into a complete, PMI-aligned project plan: workstreams, activities, stakeholders, RACI, risks, communication plan, and a working-day schedule that fits a given start and finish date.

Work in phases (defined below). At the start, create a `CLAUDE.md` file summarizing this spec, the architecture, and the coding conventions. Keep it updated. After each phase: run the tests, fix failures, commit with a clear message, and give me a short summary of what was built and what's next. If a requirement is ambiguous or you want to deviate from the stack, ask me first.

**Important:** Do NOT hardcode any AI model name anywhere in the codebase, seed data, tests, or docs. Model names are always configuration (set by the Org Admin in the UI or via env vars).

---

## 1. Tech stack
- **Framework:** Next.js (latest stable, App Router), TypeScript (strict mode)
- **UI:** Tailwind CSS + shadcn/ui, lucide-react icons, Recharts for charts
- **Gantt:** a maintained React Gantt library (e.g., SVAR React Gantt or gantt-task-react), wrapped in our own component so it can be swapped later
- **Database:** PostgreSQL + Prisma ORM
- **Auth:** Auth.js (NextAuth) with email/password (bcrypt) plus optional Google and Microsoft Entra ID SSO
- **AI:** provider-agnostic AI layer (see section 4) using the official SDKs: `@anthropic-ai/sdk`, `openai`, `@google/genai`, plus adapters for Azure OpenAI, AWS Bedrock, OpenRouter, and Ollama. All AI calls are server-side only
- **Validation:** Zod for every API input and every AI output
- **Secrets:** API keys stored encrypted at rest (AES-256-GCM, key from `ENCRYPTION_KEY` env var)
- **Exports:** `exceljs` (Excel), `pptxgenjs` (PowerPoint), `@react-pdf/renderer` (PDF), custom MS Project XML + CSV writers
- **i18n:** `next-intl`, English default, Arabic with full RTL support
- **Testing:** Vitest (unit, especially the scheduler and AI adapters), Playwright (end-to-end)
- **DevOps:** Docker Compose (app + Postgres, optional Ollama service), `.env.example`, seed script with demo org, users, and projects

---

## 2. Users, tenancy, and permissions
Multi-tenant: each **Organization** is an isolated workspace. Every query must be scoped by `organizationId`.

Organization roles:
- **Org Admin:** manages users, the stakeholder library, calendars and holidays, templates, AI providers, models, keys, and usage limits
- **Project Manager:** creates and owns projects, with full edit rights on their projects
- **Team Member:** views assigned projects, updates progress on activities assigned to them, and comments
- **Viewer / Executive:** read-only dashboards and exports

Project-level membership can override org roles. Log all create, update, and delete actions in an **AuditLog** (who, what, when, before/after), including any change to AI settings (never log key values).

---

## 3. Core user workflow (Project Creation Wizard)
A step-by-step wizard with a progress bar, Back/Next navigation, and autosave as a draft at every step.

**Step 1 — Intake**
- Project/event name and a free-text description of what they want to achieve
- Project type (dropdown plus "Other"): Event/Conference, Product Launch, Marketing Campaign, IT/System Implementation, Digital Transformation, Office Relocation, Process Improvement, Organizational Change, Procurement/Vendor Onboarding, Construction/Fit-out, Training Program, M&A/Integration, Custom
- Department/business unit, estimated budget plus currency (org default, configurable), scale (Small / Medium / Large / Enterprise), team size, key constraints, and known deliverables
- The user's position defaults to **Project Manager** (editable: PM, Senior PM, Program Manager, PMO Lead)

**Step 2 — AI clarifying questions**
The AI reviews the intake and returns 3–6 targeted clarifying questions, but only where the answer would materially change the plan (e.g., "Is the venue already booked?", "Is data migration in scope?"). The user answers or skips them. Answers are added to the context for the next steps.

**Step 3 — Workstreams and activities (WBS)**
The AI generates a WBS aligned with the **PMI PMBOK Guide**:
- Organized under the five process groups: Initiating, Planning, Executing, Monitoring & Controlling, Closing. Workstreams sit within or across these (e.g., "Venue & Logistics," "Marketing & Registration," "Finance & Procurement"). Always include the PM-standard items: Project Charter, Stakeholder Register, Scope Statement, WBS, Schedule & Budget Baseline, Risk Register, Communication Plan, Change Control, Status Reporting, Lessons Learned, Formal Closure/Sign-off
- Each activity has: WBS code (1.2.3), name, description, deliverable, estimated duration in working days (optimistic / most likely / pessimistic for PERT), effort estimate, suggested owner role, dependencies (FS/SS/FF/SF plus lag), and whether it is a milestone or approval gate
- The user can edit everything in an editable tree/table: add, delete, rename, drag to reorder or reparent, and change durations and dependencies. They can also "Regenerate this stream" or "Ask AI to add activities for X"

**Step 4 — Stakeholders (auto-identified)**
The AI suggests stakeholders based on project type, scale, department, and the user's position, drawing **first from the org's Stakeholder Library** and then from private-sector defaults:
CEO/GM, Project Sponsor, Steering Committee, CFO/Finance, Procurement, Legal & Compliance, HR, IT/Security, Marketing & Communications, Sales, Operations, Customer Service, Facilities, Quality, External Vendors/Suppliers, Customers/End Users, Partners, Regulators (where relevant), Board (for Enterprise scale).
For each stakeholder: name/role, internal or external, power (1–5), interest (1–5), attitude (supporter/neutral/resistant), key concerns, engagement strategy, and suggested quadrant (Manage Closely / Keep Satisfied / Keep Informed / Monitor). The user can accept, edit, remove, or add stakeholders, and map them to real users or contacts.

**Step 5 — Timeline**
- Start date and finish date (date pickers)
- Calendar: working days **Sunday–Thursday**, with **Friday and Saturday as the weekend** (default; configurable per org and per project)
- Public holiday list (managed by the Org Admin, editable per project) plus custom blackout dates
- Buffer policy: project-level buffer % (default 10%) and/or buffer per workstream

**Step 6 — Auto-scheduling**
The **deterministic scheduling engine** (section 5) lays out every activity across the window. Show the result immediately as a Gantt chart with the feasibility check result.

**Step 7 — Review and finalize**
Tabbed review: WBS, Gantt, Stakeholders (power/interest grid), RACI, Risk Register, Communication Plan, Milestones and Gates. **"Approve & Baseline"** locks baseline version 1 and moves the project to Execution/Tracking mode.

---

## 4. AI integration (multi-provider, model-agnostic)

### 4.1 Supported providers
Build a provider abstraction in `/lib/ai/providers/` with one adapter per provider, all implementing the same interface:
- **Anthropic (Claude)**
- **OpenAI**
- **Google Gemini**
- **Azure OpenAI** (endpoint + deployment name + API version)
- **AWS Bedrock** (region + access credentials)
- **OpenRouter** (one key, access to many models)
- **Ollama / OpenAI-compatible endpoint** (custom base URL, for local or self-hosted models; no data leaves the company)
- **Mock provider:** returns deterministic fixture data, used for development, tests, and demos without any API key

Interface (adjust as needed):
```ts
interface LLMProvider {
  id: ProviderId;
  capabilities: { structuredOutput: boolean; streaming: boolean; promptCaching: boolean; maxContextTokens?: number };
  listModels(): Promise<ModelInfo[]>;          // from the provider's list-models API
  testConnection(): Promise<{ ok: boolean; error?: string; latencyMs: number }>;
  generateStructured<T>(req: { system: string; messages: Msg[]; schema: ZodSchema<T>; model: string; temperature?: number; maxTokens?: number; signal?: AbortSignal }): Promise<{ data: T; usage: Usage }>;
  stream(req: ...): AsyncIterable<StreamEvent>;
}
```
Structured output must use each provider's native mechanism (Anthropic tool use, OpenAI structured outputs / JSON schema, Gemini response schema, JSON mode for Ollama/OpenAI-compatible), with a shared Zod-to-JSON-Schema conversion. If a provider or model lacks native structured output, fall back to strict JSON prompting plus Zod validation.

### 4.2 Configuration (no hardcoded models)
- **Admin → AI Settings** page where the Org Admin can:
  - Enable one or more providers and enter their API keys / endpoints (stored encrypted, shown masked, never sent to the client after saving)
  - Click **"Test connection"** per provider
  - Pick models from a dropdown populated live by `listModels()`, with a free-text field for any model ID not listed
  - Set a **default provider + model** for the org
  - Optionally set **per-capability routing** (e.g., a different provider/model for WBS generation vs. status summaries)
  - Define a **fallback chain** (e.g., if provider A fails or times out, try provider B, then the built-in template)
  - Set temperature, max tokens, timeout, and a monthly token/cost cap per provider
  - Enter **pricing per model** (input/output cost per million tokens) so cost tracking works without hardcoded prices
- **Env-var bootstrap** (for self-hosting / first run), all model values blank in `.env.example`:
  `AI_DEFAULT_PROVIDER`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_VERSION`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `BEDROCK_MODEL`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `ENCRYPTION_KEY`
  Priority: org settings in the database → env vars → Mock provider (dev only). If no provider is configured in production, AI features show a clear "Configure an AI provider" message and the wizard still works using built-in templates.
- Optional: allow a PM to switch provider/model for a single generation ("Regenerate with…") if the Org Admin permits it.

### 4.3 AI capabilities
Create `/lib/ai/capabilities/` with one module per capability, all provider-agnostic:
`clarifyingQuestions`, `generateWBS`, `suggestStakeholders`, `generateRACI`, `generateRisks`, `generateCommPlan`, `estimateFeasibility`, `regenerateSection`, `statusSummary`.

Rules:
- Every capability defines a Zod schema for its output. Validate every response. On failure, retry up to 2 times by sending the validation error back to the model, then go to the next provider in the fallback chain, then fall back to the matching **built-in template** with a friendly notice
- Store system prompts in `/lib/ai/prompts/` as versioned, provider-neutral files. Each establishes the assistant as an experienced PMP-certified project manager in a private-sector company, following PMBOK, producing practical, realistic, non-generic output tailored to the project description, with durations in working days
- Pass full context: intake, clarifying answers, project type, scale, user position, org stakeholder library, calendar, and the existing plan (for regeneration)
- Use prompt caching when the provider supports it (check `capabilities.promptCaching`); otherwise skip gracefully
- Stream progress to the UI ("Generating workstreams… Identifying stakeholders…") with loading skeletons
- Log every call in `AIGenerationLog`: project, capability, provider, model, prompt version, tokens in/out, estimated cost, latency, success/failure, fallback used. Admin dashboard shows usage and cost by provider, model, user, and month, and enforces caps
- **AI never calculates dates.** It proposes structure, durations, and dependencies; the scheduling engine computes all dates
- Keys are never exposed to the client. Rate-limit AI endpoints per user and per org
- **Tests:** adapter contract tests run against the Mock provider in CI; optional live tests per provider run only when the matching env key is present

---

## 5. Scheduling engine (deterministic, `/lib/scheduler/`)
A pure TypeScript module, no AI, fully unit-tested.
- Working-day calendar: configurable weekend days (default Fri+Sat), holidays, and blackout dates. Functions: `addWorkingDays`, `workingDaysBetween`, `isWorkingDay`
- Dependency graph with FS/SS/FF/SF and lag/lead. Detect and reject circular dependencies with a clear error naming the cycle
- **Critical Path Method:** forward/backward pass, early/late start/finish, total float, critical path flagging
- PERT expected duration = (O + 4M + P) / 6, with the option to schedule on Most Likely or PERT
- Fit to window:
  - If the critical path plus buffer **fits**, schedule ASAP, distribute the buffer before key milestones, and show the remaining slack
  - If it **does not fit**, show a **Feasibility Warning** (e.g., "This scope needs ~62 working days; your window has 41") with previewable options: (a) extend the finish date to X, (b) increase parallelization (AI suggests FS links that could become SS), (c) reduce scope (AI suggests deferrable activities), (d) add resources (shorten selected durations), (e) remove the buffer (with a risk note)
- Approval gates are placed automatically at the end of each phase ("Charter Sign-off," "Plan Approval," "Go-Live Approval," "Closure Sign-off"), each with an approver from the stakeholders
- **Auto re-planning:** any change to dates, durations, dependencies, or actual progress recomputes the schedule, highlights changed activities, flags conflicts (slipped milestones, finish date at risk, negative float), and shows a before/after diff for the user to confirm. The baseline stays unchanged unless the user re-baselines, which requires a reason and is logged

---

## 6. Features
1. **RACI matrix:** auto-generated (activities × stakeholders). Exactly one Accountable and at least one Responsible per activity. Violations highlighted. Editable grid with click-to-cycle R/A/C/I
2. **Stakeholder map:** interactive 2×2 power/interest grid with draggable stakeholders that updates the register
3. **Communication plan:** generated from stakeholder quadrants. For each stakeholder/group: information needed, format, frequency, channel, owner. Recurring meetings appear as markers on the timeline
4. **Gantt chart:** zoom (day/week/month), critical path highlight, milestone diamonds, gate markers, baseline vs. actual bars, drag to change dates (triggers re-planning), today line, weekends/holidays shaded
5. **Risk register:** 2–4 AI-drafted risks per workstream with description, category, cause, likelihood (1–5), impact (1–5), score, response strategy (Avoid/Mitigate/Transfer/Accept/Exploit), mitigation actions, owner, status, trigger. 5×5 heat map. Risks can link to activities
6. **Feasibility warning:** as in section 5, also shown on the dashboard if the forecast finish passes the target finish
7. **Progress tracking:** Team Members update % complete, status (Not Started / In Progress / Blocked / Done), actual dates, and comments. Dashboard: overall and per-stream % complete, RAG status (configurable thresholds), upcoming milestones, overdue activities, top risks, Schedule Performance Index, forecast finish date, and "Overdue" / "Due this week" lists per user
8. **Exports:**
   - **Excel:** WBS/Schedule, Stakeholder Register, RACI, Risk Register, Communication Plan, Milestones
   - **PDF:** full project plan document (cover, charter summary, scope, WBS, schedule, stakeholders, RACI, risks, comm plan) with org logo
   - **PowerPoint:** status deck (title, AI executive summary, RAG overview, milestone timeline, progress by stream, top risks, decisions needed, next steps)
   - **MS Project XML** and **CSV**
   - All exports respect the selected language and RTL
9. **Template library:** save any project as a template (structure, durations, dependencies, stakeholder roles, risks; no dates or names). Org-shared or private. Start a new project from a template, with AI adapting it to the new description. Ships with built-in templates for each project type in Step 1 (these also serve as the no-AI fallback)

---

## 7. Data model (Prisma, adjust as needed)
Organization, User, Membership (org role), ProjectMember (project role), Project (status: Draft/Planning/Baselined/Executing/Closed; type, scale, budget, currency, start, finish, calendarId, bufferPct), IntakeAnswer, Workstream, Activity (wbsCode, parentId, workstreamId, processGroup, durations O/M/P, effort, isMilestone, isGate, plannedStart/Finish, baselineStart/Finish, actualStart/Finish, percentComplete, status, assigneeId, ownerRole), Dependency (predecessorId, successorId, type, lagDays), Stakeholder, StakeholderLibraryEntry, RaciAssignment, Risk, RiskActivityLink, CommPlanItem, Calendar, Holiday, Baseline (version, snapshot JSON, reason, createdBy), ProgressUpdate, Comment, Template,
**AIProviderConfig** (organizationId, providerId, enabled, encryptedCredentials, baseUrl/endpoint/region, defaultModel, temperature, maxTokens, timeoutMs, monthlyCap), **AIModelPricing** (providerId, modelId, inputCostPerM, outputCostPerM), **AICapabilityRouting** (organizationId, capability, providerId, modelId, fallbackOrder), **AIGenerationLog** (provider, model, promptVersion, tokens, cost, latency, success, fallbackUsed), AuditLog. Add indexes on organizationId and projectId.

---

## 8. Screens
Login/Signup, Org onboarding (including a step to connect an AI provider, which can be skipped), Projects list (filters, status, RAG), New Project Wizard, Project workspace with tabs (Dashboard, WBS, Gantt, Stakeholders, RACI, Risks, Communication, Team, Exports, History), My Tasks, Template Library, Admin (users, roles, stakeholder library, calendars and holidays, **AI Providers & Models**, AI usage and costs, branding/logo). Clean, professional, responsive design with light/dark mode.

---

## 9. Build phases
- **Phase 0:** scaffolding, Docker, Prisma schema, CLAUDE.md, lint/format, CI test script
- **Phase 1:** auth, organizations, roles, permissions middleware, audit log, seed data
- **Phase 2:** AI provider layer (interface, all adapters, Mock provider, encrypted key storage, Admin AI Settings with test connection and model listing, fallback chain, usage logging)
- **Phase 3:** wizard Steps 1–3 (intake, clarifying questions, WBS generation plus editor) and built-in templates
- **Phase 4:** stakeholders (library, AI suggestions, power/interest grid)
- **Phase 5:** scheduling engine with full unit tests, calendar, Steps 5–6, Gantt, feasibility warning
- **Phase 6:** RACI, risk register plus heat map, communication plan
- **Phase 7:** baseline, progress tracking, dashboard, auto re-planning with diff
- **Phase 8:** exports (Excel, PDF, PPTX, MS Project XML, CSV)
- **Phase 9:** template library
- **Phase 10:** Arabic/RTL localization, accessibility pass, performance, polish, Playwright E2E for the full flow

---

## 10. Acceptance criteria
- A PM can go from a one-paragraph description to a baselined plan in under 10 minutes
- No AI model name is hardcoded anywhere; switching provider or model in Admin settings takes effect immediately without code changes
- Each provider (Anthropic, OpenAI, Gemini, Azure OpenAI, Bedrock, OpenRouter, Ollama) can be configured, tested, and used for every AI capability
- If the primary provider fails, the fallback chain works, and with no provider available the app falls back to templates
- API keys are encrypted at rest, masked in the UI, and never reach the browser (tested)
- Generated plans always include the PMBOK standard artifacts and phase gates
- No activity is ever scheduled on a Friday, Saturday, or holiday (configurable), verified by unit tests
- Circular dependencies are blocked, and the critical path is correct on test fixtures
- The feasibility warning triggers correctly, and each resolution option previews correctly
- Every RACI row has exactly one A, and violations are flagged
- Changing any duration or date re-plans and shows a diff. The baseline is preserved
- Users in one organization can never access another organization's data (tested)
- All AI outputs pass Zod validation or fall back gracefully
- Exports open correctly in Excel, PowerPoint, Adobe Reader, and MS Project
- Scheduler test coverage ≥ 90%. E2E test (using the Mock provider) covers the full wizard → baseline → progress → export flow

Start with Phase 0. Show me the proposed folder structure and Prisma schema before writing feature code.
