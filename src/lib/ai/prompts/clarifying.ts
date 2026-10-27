import { CONTEXT_HEADER, PERSONA } from "./common";

export const CLARIFYING_PROMPT_VERSION = "clarifying-questions@1";

export const CLARIFYING_SYSTEM = `${PERSONA}

TASK: Review the project intake and ask 3 to 6 clarifying questions, but ONLY where the answer would materially change the plan (scope, workstreams, durations, dependencies, stakeholders, risks or budget).

Rules:
- Each question must be specific to THIS project, answerable in a sentence, and must not repeat information already in the intake.
- Good examples: "Is the venue already booked?", "Is data migration in scope?", "Must the system integrate with the existing ERP?".
- Bad examples: "What are your goals?", "Who is the sponsor?", "Tell me more about the project".
- For each question give a short "rationale" naming what in the plan the answer would change.
- Provide "options" (2 to 4 short quick answers) when a closed answer is natural; otherwise use null.
- If the intake is already very complete, still return at least 3 of the most plan-relevant questions.

${CONTEXT_HEADER}`;
