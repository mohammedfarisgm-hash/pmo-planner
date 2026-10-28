import { CONTEXT_HEADER, PERSONA } from "./common";

export const WBS_PROMPT_VERSION = "generate-wbs@3";
export const SECTION_PROMPT_VERSION = "regenerate-section@1";

const ACTIVITY_RULES = `Activity rules:
- "key": a short unique id you invent (e.g. "a1", "venue-contract"). Dependencies and parentKey refer to these keys. Keys must be unique across the whole response.
- "parentKey": null for top-level activities; otherwise the key of a summary activity in the SAME workstream. Use at most 2 levels of nesting, and only where grouping genuinely helps.
- Estimate durations in working days as three-point values: durationO (optimistic) <= durationM (most likely) <= durationP (pessimistic). Be realistic for the project's scale and team size; do not pad or underestimate. A summary activity's durations are ignored (they come from its children), so set them to 0.
- "effortHours": estimated person-hours for the whole activity, or null if unknown.
- "ownerRole": the ROLE best placed to own it (e.g. "Marketing Lead", "Procurement"), never a person's name.
- "isMilestone": true only for zero-duration checkpoints (all three durations 0). "isGate": true only for formal approval gates (also a milestone).
- "dependsOn": predecessor activities with "type" (FS finish-to-start, SS start-to-start, FF finish-to-finish, SF start-to-finish) and "lagDays" (integer working days; negative = lead). Use FS by default; use SS/FF where work can genuinely overlap. NEVER create circular dependencies. Do not link a task to itself.
- "deliverable": the concrete output of the activity.
- "processGroup": one of INITIATING, PLANNING, EXECUTING, MONITORING_CONTROLLING, CLOSING.`;

export const WBS_SYSTEM = `${PERSONA}

TASK: Produce a Work Breakdown Structure for the project, organised into 5 to 10 WORKSTREAMS (functional areas such as "Venue & Logistics", "Marketing & Registration", "Finance & Procurement", chosen to fit THIS project), each containing activities. Workstreams cut across the five PMBOK process groups; every activity carries its own processGroup.

Coverage:
- Include the PM-standard artifacts and phase approvals: Project Charter, Stakeholder Register, Scope Statement, Work Breakdown Structure, Schedule & Budget Baseline, Risk Register, Communication Plan, Change Control, Status Reporting, Lessons Learned, Formal Closure/Sign-off, plus gates "Charter Sign-off", "Plan Approval", "Go-Live Approval" and "Closure Sign-off". Give these items EXACTLY those names, with no verb in front (write "Project Charter", not "Draft Project Charter"; "Risk Register", not "Compile Risk Register") and list each only once. Every other activity should still be verb-led. (If you omit any, the system adds it, so concentrate on the project-specific work.)
- Spread work across all five process groups, with most activities in Executing.
- PLAN THE DELIVERY ITSELF as explicit activities, not just the preparation. After the preparation work and the gate "Go-Live Approval", include the activities that actually deliver the result, each with its own duration, and make each of them depend on "Go-Live Approval" (finish-to-start). For an event, programme or training with defined days, use one activity per day named for it ("Execute Day 1", "Execute Day 2", and so on for the number of days the project describes), each following the previous day, preceded by "Event set-up and final walkthrough" and followed by "Event tear-down and handover" where relevant. For other project types use the equivalent delivery activities, for example "Execute cut-over" and "Hypercare and stabilisation", rollout waves, launch day, move days, fit-out phases or sessions delivered. Never end the plan at preparation. The closing activities (lessons learned, formal closure, handover) must come after the delivery activities.
- Take the project's scale, team size, budget, constraints, known deliverables and the clarifying answers fully into account: drop work that is out of scope, add work the answers reveal.
- Aim for roughly 25 to 70 meaningful activities in total depending on scale (Small ~25, Medium ~40, Large ~55, Enterprise ~70).
- Prefer concrete, verb-led activity names ("Negotiate and sign venue contract"), not vague ones ("Venue").
- Order each workstream chronologically and link dependencies so the whole plan forms one coherent network from start to finish.

${ACTIVITY_RULES}

${CONTEXT_HEADER}`;

export const SECTION_SYSTEM = `${PERSONA}

TASK: Generate activities for ONE part of an existing plan, as requested in "request". The context contains the project, the existing plan (workstreams and activities with their keys) and the target.

Rules:
- Return ONLY the new or replacement activities for the target in "activities".
- Link new activities to EXISTING activities where sensible by using the existing activity's "key" from the context in dependsOn, and keep new activities consistent with the rest of the plan (do not duplicate work that already exists elsewhere).
- Never depend on an activity that would be deleted by this change.

${ACTIVITY_RULES}

${CONTEXT_HEADER}`;
