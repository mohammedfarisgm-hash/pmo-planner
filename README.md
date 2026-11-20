# PMO Planner

AI-assisted, multi-tenant project planning web app for Project Managers in
private-sector organizations. Turns a one-paragraph project/event
description into a complete, PMI/PMBOK-aligned plan — WBS, stakeholders,
RACI, risks, communication plan — and a deterministic working-day schedule,
through to an approved, trackable baseline.

Using it: [`docs/USER-GUIDE.md`](./docs/USER-GUIDE.md) (project managers) and
[`docs/ADMIN-GUIDE.md`](./docs/ADMIN-GUIDE.md) (Org Admins and whoever runs it).

See [`CLAUDE.md`](./CLAUDE.md) for architecture, conventions, and phase
status. **Read it before making non-trivial changes** — it documents
version-specific conventions (Next.js 16, shadcn/ui's current style,
Prisma 6) that differ from common training-data assumptions.

## Prerequisites

- Node.js 22 LTS (or any version >= 20.9 that Next.js 16 supports)
- Docker + Docker Compose (for PostgreSQL, and optionally a local Ollama
  model runner)

## Getting started

```bash
cp .env.example .env
# Fill in at least DATABASE_URL and ENCRYPTION_KEY (openssl rand -hex 32).
# Everything AI-related can stay blank — the app works via built-in
# templates with no provider configured.

docker compose up -d postgres   # or: docker compose up -d (also starts the app)

npm install
npm run db:migrate              # applies prisma/migrations
npm run db:seed                 # demo org, users, projects
npm run dev
```

Open http://localhost:3000.

To run the whole stack (app + Postgres) in Docker:

```bash
docker compose up --build
```

To additionally run a local Ollama model runner (self-hosted AI, no data
leaves the company):

```bash
docker compose --profile ollama up --build
```

## Local development without Docker

If you can't run Docker/Postgres locally, you can still work on anything
that doesn't need a live database:

```bash
npm install
npm run typecheck
npm run lint
npm run test            # Vitest unit tests: scheduler, AI Mock adapters, crypto
```

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js dev/build/start |
| `npm run lint` | ESLint (flat config; Next.js 16 removed `next lint`) |
| `npm run format` / `format:check` | Prettier |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test` / `test:watch` / `test:coverage` | Vitest unit tests |
| `npm run test:e2e` | Playwright E2E (runs against the Mock AI provider) |
| `npm run db:migrate` | `prisma migrate dev` |
| `npm run db:studio` | Prisma Studio |
| `npm run db:seed` | Seed demo org/users/projects |
| `npm run check:no-hardcoded-models` | Fails if a literal AI model ID is hardcoded anywhere |
| `npm run ci` | Full gate: format, typecheck, lint, model-name guard, Prisma validate+generate, unit tests w/ coverage, Playwright (`SKIP_E2E=1` to skip the last step) |

## Tech stack

Next.js 16 (App Router, TS strict) · Tailwind CSS v4 + shadcn/ui ·
PostgreSQL + Prisma 6 · Auth.js v5 · provider-agnostic AI layer (Anthropic,
OpenAI, Gemini, Azure OpenAI, Bedrock, OpenRouter, Ollama, Mock) · Zod ·
exceljs / pptxgenjs / @react-pdf/renderer for exports · next-intl (EN/AR,
RTL) · Vitest + Playwright.
