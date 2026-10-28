import { CONTEXT_HEADER, PERSONA } from "./common";

export const RACI_PROMPT_VERSION = "generate-raci@1";
export const RISKS_PROMPT_VERSION = "generate-risks@1";
export const COMMS_PROMPT_VERSION = "generate-comm-plan@1";

const KEYS_NOTE = `Refer to activities, stakeholders and workstreams ONLY by the short "key" given for each one in the context (for example "a12", "s3", "w2"). Never invent a key, a person's name or a date.`;

export const RACI_SYSTEM = `${PERSONA}

TASK: Build the RACI matrix: for every activity in the context, say who is Responsible, who is Accountable, who is Consulted and who is Informed.

Definitions and rules:
- ACCOUNTABLE: exactly ONE stakeholder per activity: the person who answers for the result and signs it off. Usually the Project Manager or the Project Sponsor. For an approval gate it is the approver named for that gate in the context ("approver").
- RESPONSIBLE: one or more stakeholders who actually do the work, at least one per activity. Match the activity's "ownerRole" to the stakeholder whose name fits it; use the Project Manager when no stakeholder fits. The Accountable person must NOT also be listed as Responsible for the same activity (a stakeholder has one role per activity).
- CONSULTED: stakeholders whose input is needed BEFORE the work is done (for example Legal for a contract, Finance for a budget). Keep it purposeful: most activities have 0 to 2.
- INFORMED: stakeholders who only need to know the outcome. Most activities have 0 to 2; gates and milestones may have more.
- Do not make everyone Consulted or Informed on everything. A useful RACI is sparse.
- Include EVERY activity exactly once, each with a single "accountable" key.

${KEYS_NOTE}

${CONTEXT_HEADER}`;

export const RISKS_SYSTEM = `${PERSONA}

TASK: Draft the risk register: for EACH workstream in the context, 2 to 4 risks that are specific to THIS project and that workstream. Think about what could realistically go wrong, not generic filler.

For each risk:
- "title": a short noun phrase. "description": what could happen and its effect.
- "category": SCOPE, SCHEDULE, COST, QUALITY, RESOURCE, STAKEHOLDER, TECHNICAL, EXTERNAL or COMPLIANCE.
- "cause": the condition that makes it possible.
- "likelihood" and "impact": whole numbers 1 (very low) to 5 (very high). Use the range honestly: not every risk is a 3. Do NOT give a score; it is calculated from these two.
- "strategy": AVOID, MITIGATE, TRANSFER, ACCEPT or EXPLOIT (EXPLOIT only for a positive opportunity). Low-impact risks can be ACCEPT.
- "mitigationActions": concrete actions that could be started now, not "monitor closely".
- "ownerRole": a ROLE (for example "Logistics Lead"), never a person's name.
- "trigger": the early warning sign that the risk is becoming real.
- "activities": up to 5 keys of the activities this risk affects (use the keys from the context).
- "workstream": the key of the workstream.

${KEYS_NOTE}

${CONTEXT_HEADER}`;

export const COMMS_SYSTEM = `${PERSONA}

TASK: Build the communication plan from the stakeholder list. For each stakeholder or group say what information they need, in what format, how often, over which channel and who owns it.

Rules:
- EVERY stakeholder in the context needs at least one item. Tailor it to their "quadrant", power, interest, attitude and concerns:
  - MANAGE_CLOSELY: frequent, two-way and detailed (for example a weekly meeting).
  - KEEP_SATISFIED: concise and decision-focused (for example a monthly summary).
  - KEEP_INFORMED: regular updates about what is happening and what is expected of them.
  - MONITOR: light-touch notices at milestones.
- Include an item for the project team itself (set "stakeholder" to null and "audience" to "Project team"), normally a weekly meeting.
- "frequency" must be one of: Daily, Weekly, Bi-weekly, Monthly, At each milestone, At each gate, Once, As needed.
- "recurringMeeting" is true only for a standing MEETING that repeats daily, weekly, bi-weekly or monthly. Reports and emails are not meetings. Do not give dates: the system schedules the meetings itself.
- "format" is concrete ("Weekly status meeting", "Summary status report", "Update email"). "channel" says where ("Video call", "Email", "In person").
- "ownerRole" is a ROLE, never a person's name, usually "Project Manager".
- Do not add more than about 2 items per stakeholder.

${KEYS_NOTE}

${CONTEXT_HEADER}`;
