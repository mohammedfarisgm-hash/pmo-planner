# Export checklist: open the files and look

The export files have been read back by programs (Excel, CSV, PDF, PowerPoint and XML parsers) in the tests, but they have
**not** been opened in Excel, PowerPoint, a PDF reader or MS Project. This is what to check when you do.

Make the samples (English and Arabic of every export, from a sample project, into `exports/samples/`):

```bash
npm run samples:exports
```

| File (in `exports/samples/`) | Open with | What to look for |
|---|---|---|
| `plan-workbook-en.xlsx` | Excel | Sheets: About, Timeline, WBS & Schedule, Stakeholders, RACI, Risks, Communication Plan, Milestones, Change Log. Dates are real dates (click one: it is a date, not text). Codes such as 1.10 stay "1.10" (not 1.1). Header row is frozen and filtered. A "Project contingency buffer" line is the last row of the schedule. No cell starts with `=`. |
| `plan-workbook-ar.xlsx` | Excel | The same, in Arabic: sheet names and headers in Arabic, the sheets read **right to left** (first column at the right edge), Yes/No are نعم / لا. The **numbers and dates are the same** as in the English file (compare a few rows). Text written by people (activity names) stays as it was typed. |
| `schedule-en.csv`, `schedule-ar.csv` | Excel (double-click) or Notepad | Opens with the right letters (Arabic headers readable in Excel, no garbled characters). Comma separated, one row per activity. |
| `project-plan-en.pdf` | a PDF reader | Cover with baseline version and export date; charter, scope, WBS, schedule table, Gantt snapshot (blue plan bars, grey baseline, red critical, orange export-date line), stakeholders, RACI (long names shortened with a legend), risks, communication plan, approved change requests. Footer on every page: project, baseline, date, page x of y. |
| `project-plan-ar.pdf` | a PDF reader | Arabic headings and labels, tables read **from the right**, text right-aligned. **Check the letters:** every Arabic word should be complete (the first letter of a word used to be missing: it was fixed, confirm it in your reader), dates read `2027-05-22` and not `22-05-2027`. Known limits: text written by people stays English; the Gantt snapshot keeps its left-to-right time axis; a line that mixes a date range with Arabic words may order its parts oddly. |
| `status-deck-en.pptx` | PowerPoint | Eight slides: title (baseline version and date on it), executive summary, RAG overview, milestone timeline, progress by workstream (a real chart: click it, "Edit data" works), top risks, decisions needed, next steps. Footer on every slide. Speaker notes hold the facts behind the decisions. |
| `status-deck-ar.pptx` | PowerPoint | Arabic titles and labels, text right to left and right-aligned, tables read from the right, font Arial. Known limits: the summary, decisions and next steps are English; shapes are not mirrored (the milestone line still runs left to right). |
| `ms-project.xml` | MS Project (File > Open) | Tasks with the working calendar (Sunday to Thursday) and holidays, dependencies with type and lag, "start no earlier than" constraints, baseline dates. Dates must match the Excel schedule. There is no Arabic version. |

If something looks wrong, note the file name, the page or sheet and what you expected, and add it to `docs/PROGRESS.md` under
"Decisions to review" (or tell the next session): the Arabic wording is a first draft and **needs native review**
(`messages/ar.json` for the screens, `src/lib/exports/labels-ar.ts` for the files).
