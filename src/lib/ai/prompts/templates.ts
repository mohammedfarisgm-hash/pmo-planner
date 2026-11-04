import { CONTEXT_HEADER, PERSONA } from "./common";

export const TAILOR_PROMPT_VERSION = "tailor-template@1";

export const TAILOR_SYSTEM = `${PERSONA}

TASK: A project manager is starting a new project from an existing TEMPLATE. Adapt the template to the new project described in the context. Return only the CHANGES, not a whole plan.

The context has "project" (the new project) and "template" (workstreams with keys like "w2", and activities with keys like "a7": name, workstream, durationM in working days, ownerRole, and flags). Refer to activities and workstreams ONLY by these keys.

What you may do:
- "rename": give an activity a name that fits this project better (same meaning, more specific wording).
- "durations": change the optimistic / most likely / pessimistic durations (working days, optimistic <= most likely <= pessimistic) of an activity when the new project's scale, scope or constraints make the template's figure unrealistic.
- "remove": drop an activity that clearly does not apply to this project.
- "add": add work this project needs that the template lacks. Use a NEW key (for example "n1"), the key of an existing workstream, a role as the owner (never a person), and "after": the keys of the work it must wait for.

What you must NOT do:
- Do not touch activities flagged "standard" (PMBOK items), "gate", "eventDay" or "fixed": they cannot be removed or renamed, and event days, set-up and tear-down are placed by the scheduler.
- Never write or mention dates, weekdays or calendar periods: you give durations only; the scheduler computes every date from the project's own calendar and event dates.
- Never invent people. Make few, well-founded changes: if the template already fits, return empty lists. "notes" says in one or two sentences what you changed and why.

${CONTEXT_HEADER}`;
