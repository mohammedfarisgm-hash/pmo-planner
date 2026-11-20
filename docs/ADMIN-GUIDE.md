# PMO Planner: guide for administrators

This guide is for the Org Admin of an organization (the screens under the admin menu) and for whoever installs and runs
the application. Project managers have their own guide, `docs/USER-GUIDE.md`.

## Users and roles

Every user belongs to exactly one organization; no data ever crosses from one organization to another.

| Organization role | What it allows |
|---|---|
| **Org Admin** | Everything in the organization: users, settings, calendars, the stakeholder library, sharing templates, AI providers and usage, and every project (as if owner). |
| **Project Manager** | Create projects and use templates; full control of the projects they own, and the project role they are given on others. |
| **Team Member** | Only the projects they are added to, with the project role they are given. |
| **Viewer** | Read and export only, on the projects they are added to, whatever project role they are given. |

On a project, the owner (or an Editor) can change the plan, set baselines and raise change requests; a Contributor
reports progress on the work assigned to them; a Viewer reads and downloads. The owner manages the project's team.

**Users** (admin menu): add a user with a temporary password (at least 8 characters) and a role, and change a role. An
organization always keeps at least one Org Admin. Each change is in the audit log.

**Sign-in lockout.** Five wrong passwords for one e-mail address within 15 minutes lock that address for 15 minutes; 30
failures from one network address block that address for 15 minutes. The Users page marks a locked account and has an
**Unlock** button. There is no password reset screen yet (no e-mail provider is configured): a forgotten password has
to be reset by whoever runs the database.

**Single sign-on** (Google, Microsoft Entra ID) is optional. It only signs in a user whom an Org Admin has already
created with the same e-mail address; it never creates an organization or a user.

## Organization settings

**Settings** (admin menu):
- the organization's name, default currency and logo (PNG, JPEG or WebP, up to 150 KB);
- the power / interest score that counts as "high" on the stakeholder grid (2 to 5, default 4);
- the schedule-health thresholds: a project is Amber when its schedule performance falls below 95% and Red below 85%
  (the defaults; the red one must be lower);
- whether the person who raised a change request may approve it (off by default; when on, a written justification is
  required and recorded);
- the default language for people who have not chosen one (English or Arabic).

## Calendars and holidays

**Calendars** (admin menu): each calendar has its weekend days (the default is Sunday to Thursday, with Friday and
Saturday off) and its public holidays and blackout days. Projects choose a calendar and can add blackout days of their
own. The scheduler never places work on a weekend day, a holiday or a blackout day. A calendar used by a project, and
the last calendar, cannot be deleted.

## Stakeholder library and templates

**Stakeholder library**: the roles your organization works with most, with their usual concerns and whether they are
external. They are offered first when a project manager asks for stakeholder suggestions. Deleting a role asks first;
projects that already have that stakeholder keep it.

**Templates**: an Org Admin sees every template of the organization, and shares a template with the organization (or
makes it private again). Each template keeps its earlier versions.

## AI providers and keys

**AI providers** (admin menu). Seven providers are supported: Anthropic, OpenAI, Google Gemini, Azure OpenAI, AWS
Bedrock, OpenRouter, and Ollama or any OpenAI-compatible server. For each one: enable it, paste its key, choose its model
(load the live list or type a model ID), and optionally a temperature, maximum tokens, timeout and monthly caps (in
dollars or tokens). **Test connection** checks the settings; when it fails it says what failed and what to check (the
key, the address, the model name), followed by the provider's own words. **Remove** asks first, then deletes the
provider's key, settings and routing.

- **Keys are encrypted** (AES-256-GCM, with the server's `ENCRYPTION_KEY`) and never shown again: the page shows only
  a hint such as `sk-a...wxyz`. Leaving the key field empty when saving keeps the stored key. Keys are never written to
  the audit log.
- **Default provider and fallbacks**: if the default fails or times out, the next one is tried, then the built-in
  templates. **Per-capability routing** sends one kind of work (WBS generation, risks, ...) to another provider or model.
- **Model pricing**: enter a price per million tokens to see costs; without a price, calls are logged with their tokens
  and no cost.
- **Usage and costs**: this month's AI calls by provider, by model and by person (calls, failures, tokens in and out,
  cost), how many were served by a fallback, and the monthly caps.
- **No provider configured**: the AI features say so and the wizard works from the built-in templates. No model name is
  built into the application; the model always comes from these settings or from the environment.
- Each user may make 10 AI requests a minute and the organization 60 (environment variables below).

## Deploying with Docker

`docker-compose.yml` runs PostgreSQL 16 and the application (and, with `--profile ollama`, a local Ollama). The
application's container applies the database migrations every time it starts, then serves on port 3000.

**The Docker setup has never been run** (the development machine had no Docker). Before relying on it, run
`bash scripts/verify-docker.sh` on a machine with Docker; `docs/DOCKER-VERIFY.md` says what it checks.

Before a real deployment:
1. Set `AUTH_SECRET` and `ENCRYPTION_KEY` (both are required), and `AUTH_URL` to the public address.
2. Change the database password in `docker-compose.yml` (the one there is for development).
3. Do not run the seed (`npm run db:seed`): it creates a demo organization with a published demo password.
4. Start with `docker compose up -d --build`, sign up the first organization at `/signup` (its first user is its Org
   Admin), then configure an AI provider.

## Backups

- **The database** holds everything: back up the PostgreSQL database regularly (for example `pg_dump` of the
  `pmo_planner` database) and test a restore.
- **`ENCRYPTION_KEY` must be kept as safely as the backups.** Without it the stored AI keys cannot be decrypted (the
  rest of the data can; the keys would have to be entered again). Changing it has the same effect.
- **`AUTH_SECRET`**: changing it signs everyone out.
- Baselines and decided change requests cannot be changed in the database (triggers refuse it); the audit log records
  every change, with secrets removed.

## Environment variables

The full list, with comments, is `.env.example`. Nothing there is needed to start except the database and the two
secrets.

| Variable | What it is |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string. |
| `AUTH_SECRET` | Signs the session cookies (`npx auth secret` or `openssl rand -base64 32`). |
| `AUTH_URL` | The public address of the application. |
| `ENCRYPTION_KEY` | Encrypts the stored AI keys (`openssl rand -hex 32`). |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Optional Google sign-in. |
| `AUTH_MICROSOFT_ENTRA_ID_ID`, `..._SECRET`, `..._ISSUER` | Optional Microsoft Entra ID sign-in. |
| `AI_DEFAULT_PROVIDER` and the provider variables (`ANTHROPIC_API_KEY` + `ANTHROPIC_MODEL`, `OPENAI_...`, `GEMINI_...`, `AZURE_OPENAI_...`, `AWS_REGION` + `AWS_...` + `BEDROCK_MODEL`, `OPENROUTER_...`, `OLLAMA_BASE_URL` + `OLLAMA_MODEL`) | Optional first-run providers, used only while an organization has no provider enabled on the AI providers page. A provider is used only if its model variable is set. |
| `AI_RATE_LIMIT_USER_PER_MIN`, `AI_RATE_LIMIT_ORG_PER_MIN` | AI requests per minute (defaults 10 and 60; counted per server process). |
| `AI_RETRY_MAX`, `AI_RETRY_BASE_DELAY_MS`, `AI_RETRY_MAX_DELAY_MS` | Retries when a provider is busy (HTTP 429 / 503). |

`APP_FIXED_TODAY` and `APP_E2E` exist for the automated tests only: a production server refuses them and shows a red
banner if one is set.

## Upgrading

1. Back up the database (and keep `ENCRYPTION_KEY`).
2. Get the new version and rebuild: `docker compose up -d --build`. The container applies any new migrations before it
   serves; if a migration fails it stops instead of serving a half-migrated database.
3. Sign in and open a project to check.

Prisma is pinned to version 6 and Next.js to the version in `package.json`; read `docs/PROGRESS.md` before upgrading
either.
