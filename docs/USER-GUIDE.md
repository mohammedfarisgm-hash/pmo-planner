# PMO Planner: guide for project managers

PMO Planner turns a description of a project or an event into a PMBOK-aligned plan (work breakdown, stakeholders, RACI,
risks, communication plan) and a working-day schedule, then tracks it against an approved baseline. This guide follows
a project from the first form to the last export. Your Org Admin looks after users, calendars, the stakeholder library
and the AI providers (see `docs/ADMIN-GUIDE.md`).

## Before you start

- **Your role decides what you can do.** A Project Manager creates projects and uses templates. On a project, the
  owner and an Editor can change the plan; a Contributor reports progress on the work assigned to them; a Viewer reads
  and downloads. An Org Admin can do everything in the organization.
- **Dates are never chosen by the AI.** The AI proposes the structure, the durations (optimistic / most likely /
  pessimistic) and the links; the scheduler works out every date from your working calendar. Nothing is ever placed on a
  weekend day, a public holiday or a blackout date, with one exception: the days of a fixed event are on the event's own
  calendar days.
- **No AI provider? The wizard still works**: every step falls back to the built-in plans and rules.

## Creating a project: the wizard

Open **New project**. The seven steps are listed at the top; a step you have reached is a link, so you can go back at
any time. Work is saved as you type ("Draft saved"). Once the project exists, the wizard is headed by its name.

1. **Intake.** Name, what you want to achieve, the project type, department, budget, currency and scale. To start from a
   template, choose it at the top: you see what it contains, and you can let the AI adapt it to your description (it
   may rename, re-estimate, remove or add work, never touch the PMBOK items, gates or event days). A project started
   from a template goes straight to Step 3.
2. **Clarify.** A few questions where the answer changes the plan. Answer what you can and skip the rest.
3. **Work breakdown.** Workstreams and activities under the PMBOK process groups. Rename, change the three estimates
   (in working days), drag to reorder or nest, and set what each activity waits for. WBS codes follow the position.
   The standard PMBOK items and the four gates (Charter Sign-off, Plan Approval, Go-Live Approval, Closure Sign-off) can
   be renamed but not deleted. Notes under the list say what was repaired in a generated plan.
4. **Stakeholders.** Suggestions come from your organization's library first. Drag a person or group on the power /
   interest grid (or use the arrow keys); the quadrant always follows power and interest.
5. **Timeline.** The earliest day you can start, then whether there is a date the project must be ready for:
   - *fixed event dates* (an event, a conference): the plan is checked against the first event day, and an
     "Execute Day N" activity is held on each event day;
   - *a go-live / deadline date*;
   - *no fixed date*: the schedule runs forward and the finish is calculated.
   Tick "flexible" only if moving the date may be offered as a way out. Choose the calendar, add project blackout days,
   the estimate to schedule on (most likely, or PERT) and the contingency buffer (default 10%). For a fixed date you also
   choose **where the contingency is held**: all of it before Go-Live Approval (the default for new projects), or shared
   out in front of the early gates. The rule can be changed until the first baseline.
6. **Schedule.** Every date, the critical path, a Gantt chart, and how many working days the preparation needs against
   those available. If the plan does not fit, you are offered real options (start earlier, use less contingency,
   overlap or shorten work, move work after the date, move a flexible date), each previewed as an actual schedule.
   Choose who approves each gate.
7. **Review.** Four tabs: the RACI (one Accountable and at least one Responsible per activity; a gate's approver is its
   Accountable person), the risk register with its heat map, the communication plan with its meeting dates, and
   Milestones and gates, where you **approve the plan and set the baseline**. Anything that blocks the baseline is
   listed with a link to where it is fixed. A finish the plan cannot meet can be accepted only with a written reason.

## Tracking a baselined project

Once baselined, the plan's structure is frozen (changes go through change control) and the project gets its tabs:

- **Dashboard.** The schedule health (Green, Amber, Red, with the reasons), percent complete, the Schedule Performance
  Index, the forecast finish against the baseline, the contingency line ("6 working days of contingency set aside, 4
  left"), progress per workstream, milestones and gates, overdue work, what is due in the next 7 days, and the top risks.
- **Gantt.** The current plan with the baseline and the actual dates. Dragging a bar proposes a change; you see its
  effect and confirm it before anything moves. A drag cannot break a link.
- **Progress.** Report status, percent complete, actual dates and a comment. Everyone on the project sees all the
  work; a Contributor updates only the work assigned to them. Whoever can edit assigns the work, only to people who can
  report on it (never to a Viewer). When reported work changes the schedule, a "plan needs updating" panel lists the
  new dates, and someone who can edit accepts them. The baseline never changes.
- **History.** Every baseline version, a comparison of any two, and a new baseline (it needs a reason).
- **Changes.** To add or remove work, change links, stakeholders, the RACI, a gate's approver or the event dates after
  the baseline, raise a change request. It shows its impact on the finish date and the critical path before anyone
  decides. The stakeholder named "Project Sponsor" (if linked to a user) or an Org Admin approves or rejects it; the
  person who raised it cannot approve it and withdraws it instead. Approval creates the next baseline version.
- **Exports.** See below.
- **Team.** Add people of your organization to the project as Editor, Contributor or Viewer.

**My tasks** (top menu) lists your open work on every baselined project: overdue, due in the next 7 days, and later.

## Exports

On a project's **Exports** tab:

- **Excel workbook**: work breakdown and schedule, timeline, stakeholders, RACI, risks, communication plan, milestones and
  a change log of every request with its status;
- **Project plan (PDF)**: cover, charter summary, scope, WBS, schedule with a Gantt picture, stakeholders, RACI, risks,
  communication plan and the approved changes;
- **Status deck (PowerPoint)**: summary, RAG overview, milestones, progress per workstream, top risks, decisions needed
  and next steps;
- **MS Project XML**: tasks with the work calendar and holidays, links with their type and lag, "start no earlier than"
  constraints and the baseline dates;
- **CSV**: one table per file; the schedule CSV ends with the contingency sentence.

Excel, PDF, PowerPoint and CSV each have an Arabic version (the "العربية" and "ع" links). Every file names the baseline
version and the date it was made, and every download is recorded in the audit log.

## Templates

- **Save as template** (on every project page) keeps the structure of the plan: work, durations, links, standard items,
  gates, roles, RACI, risks and communication plan. It never keeps dates, people's names, e-mail addresses, progress or
  baselines. Check your descriptions first: a name the project does not know (a supplier's contact typed into a
  description) may still be copied.
- **Templates** (top menu) is the library: your own templates, those shared with the organization, and the 13 built-in
  ones. Preview, start a project from one, rename, duplicate, archive, see earlier versions, and export or import a
  template as a JSON file. Your templates are private; an Org Admin can share one with the organization. A shared or
  built-in template is changed through your own copy.

## Language

The **العربية / English** button at the top switches the language for you; your choice is kept. Arabic screens read
right to left; numbers are always 0-9 and dates Gregorian. What people typed (names, descriptions) stays as written. The
Gantt chart is drawn left to right in both languages. The Arabic wording is a draft awaiting a native speaker's review.
