# Running the live AI provider tests yourself, with your own keys

The automated test suite never calls a real AI provider (the adapters are tested against local fake servers and the Mock
provider). **Nothing has been verified against a real provider except a Gemini trial** (see `docs/PROGRESS.md`, section on
real-provider notes). Bedrock, Azure OpenAI, OpenRouter, Ollama, OpenAI and Anthropic are untested live. This procedure lets you
check the ones you use, with your own keys, on your own machine.

## Rules

- Keys live **only in your local `.env`** (gitignored). Never paste a key into a chat, a commit, a test file or a screenshot.
  Nobody (including an AI assistant working on this repository) should ask you for one.
- The tests cost money (a few dozen small requests per provider, a few cents on most plans) and may be throttled on free tiers
  (the tests wait out HTTP 429/503 with backoff, up to about 90 seconds per wait).
- A provider is tested only if **both** its key and its model are in `.env`. No model name is ever hard-coded in the project:
  you choose the model, so you also choose what you pay for.

## Steps

1. Make sure you have a `.env` (copy `.env.example` if not). Fill in only the provider(s) you want to test:

   | Provider | Variables |
   |---|---|
   | Anthropic | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` |
   | OpenAI | `OPENAI_API_KEY`, `OPENAI_MODEL` |
   | Google Gemini | `GEMINI_API_KEY`, `GEMINI_MODEL` |
   | Azure OpenAI | `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_VERSION` |
   | AWS Bedrock | `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `BEDROCK_MODEL` |
   | OpenRouter | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` |
   | Ollama / OpenAI-compatible | `OLLAMA_BASE_URL`, `OLLAMA_MODEL` |

   Leave `AI_DEFAULT_PROVIDER` empty for this (it is only a first-run fallback for the app itself).

2. Run:

   ```bash
   npm run test:live
   ```

   (Node 22 must be on the PATH; on this machine see `CLAUDE.md` section 11.)

3. Read the result. For every configured provider the suite runs these checks, each a separate test:
   - **testConnection** and **listModels**: the key works and the endpoint answers.
   - **generateStructured**: a tiny structured answer that matches its schema, with token usage reported.
   - **clarifying questions** and **WBS**: the real prompts and schemas; the answer goes through the same conversion and
     validation the wizard uses (a plan with the PMBOK items, valid links, no cycles).
   - **stakeholders**, **RACI + risks + communication plan**, **status summary** (must use only the facts it is given) and
     **template tailoring** (changes the template rules accept).
   A provider that is not configured is reported as skipped. The last test, "reports which providers are configured", prints
   which providers were found (never a secret).

4. If a test fails:
   - **401 / 403**: wrong key, or the key has no access to that model.
   - **400 with no detail**: the provider rejected the schema. Gemini needed its schema simplified for this reason
     (`src/lib/ai/providers/sanitize-for-gemini.ts`); another provider may need the same kind of fix.
   - **A schema or validation error from the project's own code**: the model's answer did not fit. Copy the test name and the
     error text (not the key) into `docs/PROGRESS.md`; that is a real finding.
   - **429 / 503 that never clears**: the account's quota; try again later or with a smaller model.

5. Then try the app itself: start it (`npm run dev`), sign in as an Org Admin, open **AI providers**, add the provider with its
   key in the screen (the key is stored encrypted and is never shown again), use **Test connection**, then create a project and
   run the wizard once. The usage page (`/admin/ai/usage`) shows the calls, tokens and the cost if you entered a price for the
   model.

## What a passing run does and does not prove

It proves that the adapter speaks that provider's protocol, that the provider accepts the real schemas, and that the answers
survive the project's validation. It does not prove the **quality** of the plans and risks a model writes: read a few of them
yourself, and compare with the built-in templates.
