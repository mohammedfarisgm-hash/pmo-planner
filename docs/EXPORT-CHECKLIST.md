# Export checklist: open the files and look

The export files have been read back by programs (Excel, CSV, PDF, PowerPoint and XML parsers) in the tests, but they have
**not** been opened in Excel, PowerPoint, a PDF reader or MS Project. This is what to check when you do.

Make the samples (English and Arabic of every export, into `exports/samples/`). They come from **one real project built only
through the application's own services** (`tests/helpers/real-sample.ts`), not from a hand-written model, and need the local
database (`npm run db:local`):

```bash
npm run samples:exports
```

**The sample project** (all dates on the fixed test clock): *Annual Partner Conference*, an event project on a Sunday-to-Thursday
working week with one holiday (Thursday 1 April 2027). Earliest start Sunday 7 March 2027. A **three-day event, Thursday 3 June
to Saturday 5 June 2027**, so the event includes the weekend: Execute Day 1, 2 and 3 are held to those three calendar days.
Baselined on 7 March. Two and a half weeks later (24 March) three change requests are raised and decided (one approved, which
made baseline version 2; one rejected; one withdrawn by the person who raised it). The export date is **Monday 12 April 2027**:
the work that was due has been reported (with actual dates on or before that day), one activity is in progress, three are
overdue, and a fourth change request (move the event one week later) is waiting for the sponsor. The health is **amber**
because the preparation is in time but the contingency does not fully fit (not because of the schedule performance index:
for a fixed-date event the index never decides the state, and no file prints a "requested finish").

| File (in `exports/samples/`) | Open with | What to look for |
|---|---|---|
| `plan-workbook-en.xlsx` | Excel | Sheets: About, Timeline, WBS & Schedule, Stakeholders, RACI, Risks, Communication Plan, Milestones, Change Log. Dates are real dates (click one: it is a date, not text). **WBS codes such as 1.10 stay "1.10"** on the WBS, RACI and Milestones sheets (text cells). Header row is frozen and filtered. Timeline sheet: Execute Day 1, 2, 3 on 3, 4 and 5 June. Change Log: four requests with their decider (the withdrawn one was decided by the person who raised it) and the finish shift of the pending one (5 working days). No cell starts with `=`. |
| `plan-workbook-ar.xlsx` | Excel | The same, in Arabic: sheet names and headers in Arabic, the sheets read **right to left** (first column at the right edge), Yes/No are نعم / لا. The **numbers and dates are the same** as in the English file (compare a few rows). Every sentence the application writes (the preparation count, the contingency, the lines of a change request) is Arabic; names and text written by people or taken from the built-in plans stay as written. |
| `schedule-en.csv`, `schedule-ar.csv` | Excel (double-click) or Notepad | Opens with the right letters (Arabic headers readable in Excel, no garbled characters). Comma separated, one row per activity; the last line is the contingency sentence ("Contingency buffer: ...") in the activity column. |
| `project-plan-en.pdf` | a PDF reader | Cover with baseline version and export date; charter, scope, WBS, schedule table, Gantt snapshot (blue plan bars, grey baseline, red critical, orange export-date line; months named "Mar 2027", "Apr 2027", from the month the project starts in), stakeholders, RACI (long names shortened with a legend), risks (an empty owner reads "No owner"), communication plan, approved change requests. Footer on every page: project, baseline, date, page x of y. |
| `project-plan-ar.pdf` | a PDF reader | Arabic headings, labels and sentences, tables read **from the right**, text right-aligned. **Check the letters:** every Arabic word complete, including the ones that start with a hamza (أبكر, إدارة, أيام) and end with ئ, ى or ه (طوارئ, المستوى, اعتمده); dates read `2027-06-03` and never `03-06-2027`, with **no stray character in front of a date**; the Scope page says "و3 أخرى" (and 3 more) with the number; the WBS page lists every activity, milestones and gates with their Arabic tag after the name ("4.5 Registration closes (معلم)"). The Gantt snapshot has Arabic month names with the year ("مارس 2027") on a left-to-right time axis, starting with the month the project starts in. **If you read the text layer with a tool:** it is in display order (as in every PDF), so a line that mixes Arabic and Latin has to be put back in reading order per line ("و3 أخرى" is stored as "أخرى 3 و"); nothing is missing. Known limit: a line that mixes a date range with Arabic words may order its parts oddly. |
| `status-deck-en.pptx` | PowerPoint | Eight slides: title (baseline version and date on it), executive summary, RAG overview, milestone timeline, progress by workstream (a real chart: click it, "Edit data" works), top risks, decisions needed (the pending request, and a re-plan waiting to be confirmed), next steps. Footer on every slide. Speaker notes hold the facts behind the decisions. |
| `status-deck-ar.pptx` | PowerPoint | Arabic titles, labels **and sentences** (the summary, the health table values, the risk levels, the decisions, the next steps), text right to left and right-aligned, tables read from the right, font Arial. The Arabic deck is never worded by the AI (it would phrase in English): it is built from the same facts without it. Known limit: shapes are not mirrored (the milestone line still runs left to right). |
| `ms-project.xml` | MS Project (File > Open) | Tasks with the working calendar (Sunday to Thursday) and holidays under their own names ("Public holiday"), dependencies with type and lag, "start no earlier than" constraints, baseline dates. Dates must match the Excel schedule. There is no Arabic version. |

If something looks wrong, note the file name, the page or sheet and what you expected, and add it to `docs/PROGRESS.md` under
"Decisions to review" (or tell the next session): the Arabic wording is a first draft and **needs native review**
(`messages/ar.json` for the screens, `src/lib/exports/labels-ar.ts` for the files; counts such as "3 أيام عمل" are in `UNITS_AR`).
