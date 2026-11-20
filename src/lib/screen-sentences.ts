/**
 * What a person can be told by a server action, a service, a plan operation or a generation (slice 7f): refusals, "saved"
 * messages and progress lines. They are written in English where they are made; `screenText` (screen-text.ts) says them
 * again in the reader's language. Each sentence here is the key of its Arabic in `labels-ar.ts`.
 *
 * A new sentence that a person can see needs an entry here: `tests/unit/i18n/action-sentences.test.ts` reads the source
 * for what is thrown, flashed and streamed, and fails for one that `screenText` does not know.
 */

/** Sentences with nothing to fill in. */
export const ACTION_SENTENCES: readonly string[] = [
  // ---- what a server action says itself
  "Something went wrong. Please try again.",
  "Something went wrong",
  "You do not have permission to do that.",
  "You do not have permission to change this project.",
  "The plan has problems that must be fixed first.",
  "Invalid input",
  "Invalid settings",
  "Not allowed",
  "Choose an image first",
  "Choose a template file.",
  "Generation failed. Please try again.",
  // ---- AI settings (src/app/(app)/admin/ai/actions.ts, src/server/ai-admin.ts)
  "Saved.",
  "Connection failed.",
  "Unknown provider",
  "Unknown capability",

  "Failed",
  "Provider order saved.",
  "Routing saved.",
  "Pricing saved.",
  "Save the provider settings first.",
  // ---- "saved" messages of the template library (src/app/(app)/templates/actions.ts)
  "Template renamed.",
  "Copied to your templates.",
  "Template archived.",
  "Template restored.",
  "Shared with your organization.",
  "Made private again.",
  "Template imported to your templates.",
  "Template updated. The earlier content is kept in its version history.",
  "Version restored as the current content.",
  "Check its descriptions: names of people the project does not know (for example a supplier's contact typed into a description or an activity) may have been copied into the template.",
  // ---- progress lines of a generation (the generation route, the orchestrator, the services)
  "Reviewing your intake...",
  "Adding activities...",
  "Regenerating this workstream...",
  "Refining the response...",
  "Trying the next provider...",
  "Generating workstreams and activities...",
  "Saving the plan...",
  "Identifying stakeholders...",
  "Saving the register...",
  "Assigning responsibilities...",
  "Saving the matrix...",
  "Identifying risks...",
  "Planning communications...",
  "Adapting the template to your project...",
  // ---- why a generation gave the built-in plan (src/lib/ai/orchestrator.ts)
  "Configure an AI provider (Admin > AI Providers) to get AI-generated plans. Showing the built-in template instead.",
  "The AI provider could not produce a valid result. Showing the built-in template instead; you can retry or edit it.",
  // ---- a reason that must be written (src/lib/baseline/readiness.ts)
  "Write a reason.",
  // ---- organization settings (src/lib/org/settings.ts)
  "Logo must be a PNG, JPEG or WebP image.",
  "File content does not match its image type.",
  // ---- what a form's fields must hold (the schemas of the services)
  "Date must be YYYY-MM-DD",
  "Use a real date (YYYY-MM-DD)",
  "Give the request a title",
  "The buffer cannot be negative",
  "The buffer is limited to 50%",
  "Name the blackout",
  "Give the role a name",
  "Give the template a name",
  "A template name cannot contain an e-mail address",
  "A description cannot contain an e-mail address",
  "A note cannot contain an e-mail address",
  "A template cannot contain an e-mail address",
  "The note is too long (300 characters at most)",
  "Give the project a name",
  "Describe what you want to achieve (at least a sentence)",
  "Give the stakeholder a name",
  "Not a valid email address",
  "An added activity needs a key that starts with new-",
  "Name the new activity",
  "Change at least one field",
  "Add at least one change",
  "A key is 1-40 letters, digits, - or _",
  "Give the risk a title",
  "Describe the risk",
  "Say who this is for",
  "Say what they need to know",
  "Give a format",
  "Give a channel",
  "Say who owns it",
  "A recurring meeting must be daily, weekly, bi-weekly or monthly",
  // ---- calendars and the timeline (src/server/calendars.ts, src/server/schedule.ts, src/lib/scheduler/)
  "A calendar needs at least one working day in the week",
  "An organization needs at least one calendar",
  "Keep at least one working day",
  "Not a real calendar date",
  "That date is already marked on this calendar",
  "That date is already a blackout for this project",
  "The organization has no calendar yet",
  "Select at least one change to apply.",
  "One of the selected changes is no longer available.",
  "That option is no longer available. Review the plan again.",
  "The event cannot be moved far enough to fit.",
  "The new finish date is not valid.",
  "The new start date is not valid.",
  "Buffer must be a whole number of working days, 0 or more",
  "The activity hierarchy contains a loop",
  // ---- editing the work breakdown (src/lib/plan/ops.ts)
  "Activity name cannot be empty",
  "Workstream name cannot be empty",
  "Activity not found",
  "Workstream not found",
  "Parent activity not found",
  "Target parent not found",
  "Sibling not found",
  "Already at the top level",
  "There is no previous activity to nest under",
  "An activity cannot be moved inside itself",
  "An activity cannot depend on itself",
  "Lag must be a whole number of working days",
  // ---- stakeholders, RACI, risks, communication (src/server/governance.ts, stakeholders.ts, stakeholder-library.ts)
  "A person can have only one role on an activity.",
  "Add at least one stakeholder besides the Project Manager first (the stakeholders step).",
  "Add stakeholders first (the stakeholders step): the plan is built from them.",
  "The plan has no workstreams yet. Generate the work breakdown first.",
  "Two items share an id.",
  "Two risks share an id.",
  "Activity or stakeholder not found",
  "Item not found",
  "Risk not found",
  "Stakeholder not found",
  "Library entry not found",
  // ---- people and the team (src/server/accounts.ts, team.ts)
  "An account with this email already exists",
  // the Users page (src/app/(app)/admin/users/actions.ts; the form's own sentences are USER_FORM_PROBLEMS in accounts.ts)
  "User added.",
  "Role changed.",
  "Enter the person's name.",
  "Enter a valid email address.",
  "The password needs at least 8 characters.",
  "Choose a role.",
  // ---- the template library (src/server/templates.ts): what a built-in template says about itself
  "The built-in plan for this project type: workstreams, PMBOK standard items and gates.",

  "An organization needs at least one Org Admin",
  "User not found",
  "User not found in this organization",
  "Member not found",
  "Person not found",
  "Choose Editor, Contributor or Viewer",
  "That person is already on the team",
  "Only someone who can report progress on this project can be given work.",
  // a removal that was not confirmed (src/app/(app)/admin/library/actions.ts)
  "Nothing was deleted: confirm the deletion first.",
  "The project owner cannot be changed here",
  "The project owner is already on the team",
  // ---- baseline, progress, re-planning, moving work (src/server/baseline.ts, tracking.ts, src/lib/scheduler/reschedule.ts)
  "Baseline not found",
  "Blackout not found",
  "Calendar not found",
  "Gate not found",
  "Holiday not found",
  "Project not found",
  "Set the first baseline before re-baselining.",
  "This project already has a baseline. Use re-baseline to change it.",
  "This project is baselined; the wizard can no longer change it.",
  "This project is closed.",
  "Progress can be reported once the plan has a baseline.",
  "Re-planning starts once the plan has a baseline.",
  "Report progress on the individual activities inside this group.",
  "Assign the individual activities inside this group.",
  "You can only update activities assigned to you.",
  "Nothing has changed.",
  "Nothing would change.",
  "There is nothing to re-plan yet.",
  "The plan changed since you looked at it. Review the change again.",
  "The plan changed since you looked at it. Review the changes again.",
  "A group cannot be moved as a whole; move the activities inside it.",
  "A milestone or gate has no length. Move it instead.",
  "That activity is not part of this plan.",
  "This work has already started: its start is fixed by what really happened.",
  "This work is done; its length can no longer change.",
  // ---- change control (src/server/change-control.ts, src/lib/change/)
  "Change control starts once the project has a baseline.",
  "Change request not found",
  "Another baseline was just saved. Reload and review it first.",
  "Only the person who raised a request can refresh it.",
  "Only the person who raised a request can withdraw it.",
  "The project sponsor can already open this project.",
  "The request changed since you opened it. Review it again.",
  "This request has already been decided.",
  "This request needs a refresh before it can be approved: ask the person who raised it to refresh it.",
  "This request was decided or changed while you were approving it. Reload it.",
  "The plan moved since this request was raised (another change, progress, or a new day). Ask the person who raised it to refresh it.",
  "The plan has no execution activities yet. Open the timeline step once, then raise the request again.",
  "This project has no event dates to move.",
  "The event cannot finish before it starts.",
  "The event cannot start before the earliest day work can start.",
  "Move the event once per request.",
  "A stakeholder is linked to a user that does not exist.",
  "Two added activities or stakeholders share a key.",
  "Invalid change",
  "invalid stakeholder",
  // what follows "Change N: " (src/lib/change/ops.ts, governance.ts)
  "only activities that are already in the plan can be removed.",
  "only stakeholders that are already in the register can be removed.",
  "that activity does not exist (any more).",
  "that approver is not a stakeholder of this project.",
  "that stakeholder does not exist (add it earlier in this request).",
  "that stakeholder does not exist (any more).",
  "that workstream does not exist.",
  "there is no such link to remove.",
  // ---- the template library (src/server/templates.ts, src/lib/templates/schema.ts)
  "Restore the template before changing its content.",
  "Restore the template before publishing it.",
  "Someone else changed this template a moment ago. Reload and try again.",
  "That is already the current version.",
  "That version does not exist.",
  "This is not a PMO Planner template file.",
  "This is not a template file (it is not valid JSON).",
  "This template is archived.",
  "This template is too large to save.",
  "You cannot change this template",
];

/**
 * Sentences with names or figures in them whose words never vary: the shape is the sentence itself, `{...}` standing for
 * what is filled in. Read in this order: a more exact shape must come before a looser one that would also match.
 */
export const ACTION_SHAPES: readonly string[] = [
  // ---- progress lines and limits of a generation
  "Contacting {provider}...",
  "{provider} is busy, retrying in {seconds}s ({retry})...",
  "AI rate limit reached for this user. Try again in {seconds}s.",
  "AI rate limit reached for this org. Try again in {seconds}s.",
  "Configure {provider} before using it in the chain",
  "Connected ({ms} ms).",
  // ---- a reason that must be written, settings, the library, calendars, the timeline
  "Write a reason of at least {n} characters.",
  "Keep the reason under {n} characters.",
  "Logo must be {n} KB or smaller.",
  '"{name}" is already in the library',
  "The library is limited to {n} roles",
  "Used by {n} project(s); move them to another calendar first",
  "At most {n} blackout dates per project",
  '"{day}" is not a date in YYYY-MM-DD form',
  '"{day}" is not a real calendar date',
  "No working day within {n} days of {day}: check the weekend days and holidays",
  "Missing {permission}",
  // ---- the work breakdown and the schedule
  '"{name}" is a required PMBOK artifact and cannot be deleted. You can rename or edit it.',
  '"{name}" is a required PMBOK artifact. Move it to another workstream before deleting this one.',
  '"{name}" is a required PMBOK item and cannot be deleted.',
  "Circular dependency: {pred} already depends (directly or indirectly) on {succ}",
  "Circular dependency: {cycle}",
  "These activities cannot be ordered because of a circular or self-referencing link through a group: {names}",
  '"{name}" depends on an activity that does not exist',
  '"{name}" depends on itself',
  '"{name}" has a lag that is not a whole number',
  '"{name}" has a parent that does not exist',
  '"{name}" is its own parent',
  // ---- change control
  "A project can have at most {n} stakeholders.",
  "The event can run at most {n} days.",
  "{label} has progress recorded and cannot be removed: keep the event at least that long.",
  "{label} has progress recorded and cannot be removed.",
  "{label} has progress recorded, so activities cannot be added under it.",
  "{label} is a milestone or gate and cannot contain activities.",
  "{label} is a group. The RACI is kept on the activities and gates inside it.",
  "{label} is not an approval gate.",
  "{id} is not an activity added earlier in this request.",
  // ---- the template library
  "The template file is too large (at most {n} KB).",
  "Unsupported template version {found}; this app reads version {supported}.",
];

/**
 * Notes a rule writes after a generation, a clean-up or a change request: what it dropped, repaired or filled in
 * (`src/lib/plan/from-ai.ts`, `reduce.ts`, `cleanup.ts`, `raci/`, `risks/`, `comms/`, `stakeholders/suggest.ts`,
 * `templates/tailor.ts`, `src/server/change-control.ts`). They are stored and streamed in English and said again where
 * they are drawn. `tests/unit/i18n/generated-sentences.test.ts` reads those files and fails for a note that is not here.
 */
export const REPAIR_SENTENCES: readonly string[] = [
  "Left out the Project Manager: the plan is theirs, not an audience.",
  "Added the weekly project team meeting.",
  "A name with an e-mail address was ignored.",
  "No changes were needed.",
];

/** Repair notes with names or figures. A count has two shapes in English (one row, several rows): both are listed. */
export const REPAIR_SHAPES: readonly string[] = [
  // ---- a plan from a model (plan/from-ai.ts)
  'Dropped a dependency of "{name}" on an unknown activity ({key}).',
  'Dropped a self-dependency on "{name}".',
  'Ignored a duplicate activity key "{key}" ("{name}").',
  '"{name}" named an unknown parent ({key}); moved to the top level.',
  '"{name}" had a parent in another workstream; moved to the top level.',
  'Broke a nesting loop at "{name}".',
  'Removed a circular dependency: "{pred}" -> "{succ}".',
  'Removed a circular dependency involving "{name}".',
  // ---- links tidied, duplicates merged (plan/reduce.ts, plan/cleanup.ts)
  '"{name}" no longer lists "{pred}": it already waits for it through another activity.',
  '"{copy}" was a second copy of "{keep}" and was merged into it.',
  // ---- RACI (raci/from-ai.ts, raci/model.ts)
  "Ignored {n} row for activities that do not exist.",
  "Ignored {n} rows for activities that do not exist.",
  "Ignored {n} reference to stakeholders that do not exist.",
  "Ignored {n} references to stakeholders that do not exist.",
  "Ignored {n} repeated row for the same activity.",
  "Ignored {n} repeated rows for the same activity.",
  "{item}: the gate's approver is its Accountable person.",
  "{item}: kept one Accountable person.",
  "{item}: added a Responsible person.",
  "{item}: added an Accountable person.",
  "{item}: made one of the Responsible people Accountable.",
  "{item}: the Sponsor approves, the Project Manager prepares.",
  "{item}: the Sponsor is not responsible for day-to-day work; the Project Manager is.",
  // ---- risks (risks/from-ai.ts)
  "Ignored {n} risk for workstreams that do not exist.",
  "Ignored {n} risks for workstreams that do not exist.",
  "Left out {n} risk whose title was already in the register.",
  "Left out {n} risks whose title was already in the register.",
  "Kept the {max} highest-scoring risks in {n} workstream.",
  "Kept the {max} highest-scoring risks in {n} workstreams.",
  "Added {n} standard risk so every workstream has at least {min}.",
  "Added {n} standard risks so every workstream has at least {min}.",
  // ---- communication plan (comms/from-ai.ts)
  "{n} item referred to a stakeholder that does not exist and was kept as a group.",
  "{n} items referred to a stakeholder that does not exist and were kept as a group.",
  "Added a standard item for {n} stakeholder the answer left out.",
  "Added a standard item for {n} stakeholders the answer left out.",
  // ---- stakeholders (stakeholders/suggest.ts)
  'Dropped a duplicate suggestion for "{name}".',
  "{n} suggested quadrant was recalculated from power and interest using your organization's threshold.",
  "{n} suggested quadrants were recalculated from power and interest using your organization's threshold.",
  // ---- a template tailored by a model (templates/tailor.ts)
  'Rename ignored: no activity "{key}".',
  '"{name}" is a standard or event item and keeps its name.',
  'Duration ignored: no activity "{key}".',
  '"{name}" has a fixed length and keeps it.',
  'Removal ignored: no activity "{key}".',
  '"{name}" has sub-activities and cannot be removed.',
  '"{name}" is the last activity of its workstream and stays.',
  '"{name}" cannot be removed.',
  'Addition "{name}" ignored: its key must be new.',
  'Addition "{name}" ignored: no workstream "{key}".',
  'Addition "{name}" ignored: it contains an e-mail address.',
  // ---- what approving a change request fills in (server/change-control.ts)
  "{item}: approver set to {name} (the suggested approver).",
];

/** The sentences of repair notes that are written again piece by piece (their rules are in screen-text.ts). */
export const REPAIR_TEMPLATES = {
  /** "Changes: 2 renamed, 1 removed." (templates/tailor.ts): the list is said again part by part. */
  changes: "Changes: {list}.",
  renamed: "{n} renamed",
  retimed: "{n} re-timed",
  removed: "{n} removed",
  added: "{n} added",
  /** What approving a change request filled in from the default RACI (server/change-control.ts). */
  raciFilled:
    "{item}: Responsible {responsible}, Accountable {accountable} (filled in from the default RACI).",
  nobody: "nobody",
} as const;

/**
 * What the application itself writes about an AI provider (never the provider's own words: an error body a provider
 * sent stays as it was received, inside one of these sentences).
 */
export const AI_SENTENCES: readonly string[] = [
  "Bedrock requires an AWS region",
  "Azure OpenAI requires an endpoint",
  "Ollama / OpenAI-compatible requires a base URL",
  "AI_DEFAULT_PROVIDER=none is a test-only switch (it turns the AI off) and is refused outside test mode. Remove it from the environment, or set a real provider (for example AI_DEFAULT_PROVIDER=ANTHROPIC with its key and model).",
  // who a usage row belongs to when it is not a person of the organization (server/ai-admin.ts)
  "System",
  "Unknown user",
];

/**
 * What a failed connection test says (`failureSentence`, src/lib/ai/errors.ts): what failed and what to check, in a
 * sentence of ours, then the provider's own words exactly as received. One per kind of `ProviderErrorKind`. (It said
 * "network: Connection error.", a code word and the provider library's words: Phase 10, slice B2.)
 */
export const PROVIDER_FAILURES = {
  auth: "The provider refused the API key or credentials. Check them and save again. The provider said: {details}",
  rate_limit:
    "The provider is limiting requests right now. Wait a minute and try again. The provider said: {details}",
  timeout:
    "The provider did not answer in time. Check the address, or allow a longer timeout. The provider said: {details}",
  bad_request:
    "The provider refused the request. Check the model name and the other settings. The provider said: {details}",
  server: "The provider's own service failed. Try again later. The provider said: {details}",
  network:
    "Could not connect to the provider. Check the base URL or endpoint, and that the service is running. The provider said: {details}",
  unknown: "The connection test failed. The provider said: {details}",
} as const;

/** A sentence that comes first and is followed by another one, which is said again on its own. */
export const LEAD_INS: readonly string[] = [
  "A change request needs a reason.",
  "A re-baseline needs a reason.",
  "Say why the request is rejected.",
  "The plan misses the requested finish date.",
  "You raised this request. Write why you are approving it yourself.",
  "Saved as a template. Find it under Templates.",
];

/** A sentence added after another one, which is said again on its own. */
export const FOLLOW_UPS: readonly string[] = [
  "The plan changed since this request was raised: refresh it, or withdraw it and raise a new one.",
  "The request can no longer be applied as written: withdraw it and raise a new one.",
];

/** The sentences with a count or another sentence inside them, as they are written again (their rules are in screen-text.ts). */
export const ACTION_TEMPLATES = {
  change: "Change {n}: {what}",
  planErrors: "The plan would have errors: {issues}",
  baselineBlocked: "The baseline cannot be set yet: {things} to fix.",
  changeBlocked: "The change cannot be approved yet: {things} to fix.",
  /** A change request refused for what one of its changes holds (lib/change/ops.ts). */
  inChange: "{what} (change {n})",
  /** A template file that is refused: what is wrong with it is said again, the path of the field is kept. */
  invalidTemplate: "Invalid template: {details}",
} as const;
