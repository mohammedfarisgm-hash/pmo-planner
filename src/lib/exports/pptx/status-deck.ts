import { bufferLeftText } from "@/lib/progress/buffer";
import { readyInTimeText } from "@/lib/progress/feasibility-text";
import PptxGenJS from "pptxgenjs";
import { topOpenRisks } from "@/lib/risks/model";
import { stripControl } from "@/lib/exports/sanitize";
import type { ExportModel } from "@/lib/exports/model";
import type { DeckDecision, DeckText } from "@/lib/exports/status-facts";
import { countOf, labeller, type ExportLang, type L } from "@/lib/exports/lang";

/**
 * The status deck (16:9), eight slides: title, executive summary, RAG overview, milestone timeline, progress by
 * workstream, top risks, decisions needed, next steps. Pure: the model and the summary text in, file bytes out.
 *
 *  - The FIRST slide and every footer carry the baseline version and the export date.
 *  - The executive summary text comes from `statusSummary` (an AI phrasing of the facts, or the no-AI wording).
 *  - "Decisions needed" is built from FACTS (pending change requests, open baseline blockers, critical risks
 *    without an owner, overdue gates). The AI may only have phrased them; the fact's own sentence is kept in the
 *    speaker notes and is what is shown whenever a phrasing did not keep its reference and numbers.
 * In Arabic the fixed words (titles, table headings, row labels) are translated, text is right-aligned and set right to
 * left, tables read from the right, and the font is Arial (it has Arabic letters in every Office). The summary, the
 * decisions and everything written by people or built from figures stay as they are (English).
 */

const COLORS = {
  ink: "14213D",
  muted: "5B6577",
  head: "1F3A5F",
  band: "F3F6FB",
  line: "D5DBE5",
  GREEN: "2E9E5B",
  AMBER: "E0A100",
  RED: "C0392B",
  NONE: "8A94A6",
  white: "FFFFFF",
};
const FONT_LATIN = "Calibri";
const t = (v: string | number | null | undefined) =>
  stripControl(v === null || v === undefined ? "" : String(v));

export interface DeckInput {
  model: ExportModel;
  text: DeckText;
  decisions: DeckDecision[];
  /** Where the summary text came from, shown in the speaker notes. */
  source: "ai" | "template";
  /** The language of the fixed words (Arabic: right to left, Arial, the table columns mirrored). Default English. */
  lang?: ExportLang;
}

/** What each kind of decision is called in the speaker notes of an Arabic deck (English keeps the code, as it always has). */
export const DECISION_KIND_WORD: Record<string, string> = {
  PLAN_LATE: "late plan",
  CHANGE_REQUEST: "change request",
  BASELINE_BLOCKER: "baseline blocker",
  REPLAN_CONFIRM: "re-plan to confirm",
  RED_RISK_NO_OWNER: "critical risk without owner",
  OVERDUE_GATE: "overdue gate",
};

const RAG_LABEL = {
  GREEN: "Green: on track",
  AMBER: "Amber: at risk",
  RED: "Red: off track",
} as const;

function validLogo(url: string | null) {
  // pptxgenjs draws PNG, JPEG, GIF and SVG; WebP is left off rather than failing the export.
  return url && /^data:image\/(png|jpeg);base64,/.test(url) ? url : null;
}

function varianceText(v: number | null, L: L): string {
  if (v === null) return L("n/a");
  if (v === 0) return L("On the baseline finish");
  return L(v > 0 ? "{count} later than baseline" : "{count} earlier than baseline", {
    count: countOf(L, Math.abs(v), "working day"),
  });
}

export async function buildStatusDeck(input: DeckInput): Promise<Buffer> {
  const { model: m, text, decisions } = input;
  const lang = input.lang ?? "en";
  const L = labeller(lang);
  const rtl = lang === "ar";
  const FONT = rtl ? "Arial" : FONT_LATIN;
  const meta = m.meta;
  // English has always said "N working days" here, also for one day.
  const bufferDays = (n: number) =>
    lang === "en" ? `${n} working days` : countOf(L, n, "working day");
  const pres = new PptxGenJS();
  type Slide = ReturnType<typeof pres.addSlide>;
  // Arabic: every text is right to left and right-aligned unless a slide says otherwise; tables read from the right.
  const addSlide = (): Slide => {
    const s = pres.addSlide();
    if (!rtl) return s;
    const addText = s.addText.bind(s) as (text: unknown, opts?: Record<string, unknown>) => unknown;
    s.addText = ((text: unknown, opts: Record<string, unknown> = {}) =>
      addText(text, {
        rtlMode: true,
        lang: "ar-SA",
        ...opts,
        align: opts.align ?? "right",
      })) as never;
    const addTable = s.addTable.bind(s) as (
      rows: unknown[][],
      opts?: Record<string, unknown>
    ) => unknown;
    s.addTable = ((rows: Record<string, unknown>[][], opts: Record<string, unknown> = {}) =>
      addTable(
        rows.map((r) =>
          [...r].reverse().map((c) => ({
            ...c,
            options: {
              ...(c.options as object),
              rtlMode: true,
              align: (c.options as { align?: string } | undefined)?.align ?? "right",
            },
          }))
        ),
        Array.isArray(opts.colW) ? { ...opts, colW: [...(opts.colW as number[])].reverse() } : opts
      )) as never;
    return s;
  };
  pres.layout = "LAYOUT_16x9";
  pres.title = `${t(meta.projectName)} - ${L("status report")}`;
  pres.author = t(meta.organizationName) || "PMO Planner";
  pres.company = t(meta.organizationName);
  pres.subject = `${meta.baselineVersion ? L("Baseline version {v}", { v: meta.baselineVersion }) : L("No baseline yet")}, ${L("exported {date}", { date: meta.exportDate })}`;
  const tag = `${t(meta.projectName)}  |  ${meta.baselineVersion ? L("Baseline v{n}", { n: meta.baselineVersion }) : L("No baseline yet")}  |  ${L("Exported {date}", { date: meta.exportDate })}`;

  const slide = (title: string, n: number) => {
    const s = addSlide();
    s.background = { color: COLORS.white };
    s.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.85, fill: { color: COLORS.head } });
    s.addText(title, {
      x: 0.4,
      y: 0.12,
      w: 9.2,
      h: 0.6,
      fontFace: FONT,
      fontSize: 24,
      bold: true,
      color: COLORS.white,
    });
    s.addText(tag, {
      x: 0.4,
      y: 5.3,
      w: 8.4,
      h: 0.25,
      fontFace: FONT,
      fontSize: 9,
      color: COLORS.muted,
    });
    s.addText(`${n} / 8`, {
      x: 8.8,
      y: 5.3,
      w: 0.8,
      h: 0.25,
      fontFace: FONT,
      fontSize: 9,
      color: COLORS.muted,
      align: "right",
    });
    return s;
  };
  const bullets = (items: string[]) =>
    items.map((x) => ({
      text: t(x),
      options: {
        bullet: true,
        breakLine: true,
        fontFace: FONT,
        fontSize: 16,
        color: COLORS.ink,
        paraSpaceAfter: 8,
      },
    }));

  // 1. Title: baseline version and export date on the first slide.
  {
    const s = addSlide();
    s.background = { color: COLORS.head };
    const logo = validLogo(meta.logoDataUrl);
    if (logo)
      s.addImage({
        data: logo,
        x: 0.6,
        y: 0.45,
        w: 1.3,
        h: 0.9,
        sizing: { type: "contain", w: 1.3, h: 0.9 },
      });
    s.addText(t(meta.organizationName), {
      x: 0.6,
      y: 1.5,
      w: 8.8,
      h: 0.4,
      fontFace: FONT,
      fontSize: 16,
      color: "C9D6EA",
    });
    s.addText(t(meta.projectName), {
      x: 0.6,
      y: 1.95,
      w: 8.8,
      h: 1.1,
      fontFace: FONT,
      fontSize: 38,
      bold: true,
      color: COLORS.white,
      fit: "shrink",
    });
    s.addText(L("Status report"), {
      x: 0.6,
      y: 3.1,
      w: 8.8,
      h: 0.5,
      fontFace: FONT,
      fontSize: 22,
      color: COLORS.white,
    });
    s.addText(
      [
        {
          text: `${L("Baseline version")}: ${meta.baselineVersion ? `v${meta.baselineVersion}` : L("none yet")}`,
          options: { breakLine: true },
        },
        { text: `${L("Export date")}: ${meta.exportDate}`, options: { breakLine: true } },
        {
          text: `${L("Schedule health")}: ${meta.rag ? L(RAG_LABEL[meta.rag]) : L("not tracked yet")}`,
        },
      ],
      { x: 0.6, y: 3.9, w: 8.8, h: 1.2, fontFace: FONT, fontSize: 16, color: "C9D6EA" }
    );
  }

  // 2. Executive summary.
  {
    const s = slide(L("Executive summary"), 2);
    s.addText(t(text.headline), {
      x: 0.5,
      y: 1.0,
      w: 9,
      h: 0.6,
      fontFace: FONT,
      fontSize: 20,
      bold: true,
      color: COLORS.head,
      fit: "shrink",
    });
    s.addText(t(text.summary), {
      x: 0.5,
      y: 1.65,
      w: 9,
      h: 1.3,
      fontFace: FONT,
      fontSize: 15,
      color: COLORS.ink,
      valign: "top",
      fit: "shrink",
    });
    s.addText(bullets(text.highlights), {
      x: 0.5,
      y: 3.0,
      w: 9,
      h: 2.2,
      valign: "top",
      fit: "shrink",
    });
    s.addNotes(
      L("Summary source: {source}.", {
        source:
          input.source === "ai"
            ? L("written by the AI from the facts in this report")
            : L("built from the facts without AI"),
      })
    );
  }

  // 3. RAG overview.
  {
    const s = slide(L("RAG overview"), 3);
    const color = meta.rag ? COLORS[meta.rag] : COLORS.NONE;
    s.addShape(pres.ShapeType.ellipse, {
      x: 0.6,
      y: 1.3,
      w: 1.9,
      h: 1.9,
      fill: { color },
      line: { color },
    });
    s.addText(meta.rag ? L(meta.rag) : L("n/a"), {
      x: 0.6,
      y: 1.9,
      w: 1.9,
      h: 0.7,
      fontFace: FONT,
      fontSize: 24,
      bold: true,
      color: COLORS.white,
      align: "center",
    });
    s.addText(meta.rag ? L(RAG_LABEL[meta.rag]) : L("Not tracked yet"), {
      x: 0.4,
      y: 3.3,
      w: 2.3,
      h: 0.4,
      fontFace: FONT,
      fontSize: 14,
      align: "center",
      color: COLORS.ink,
    });
    const row = (k: string, v: string) => [
      {
        text: k,
        options: { bold: true, fontFace: FONT, fontSize: 13, fill: { color: COLORS.band } },
      },
      { text: v, options: { fontFace: FONT, fontSize: 13 } },
    ];
    s.addTable(
      [
        row(L("Progress"), L("{n}% complete", { n: meta.overallPercent })),
        row(L("Schedule Performance Index"), meta.spi === null ? L("n/a") : meta.spi.toFixed(2)),
        ...(meta.dateMode === "event"
          ? []
          : [row(L("Requested finish"), meta.requestedFinish ?? L("n/a"))]),
        ...(meta.preparation
          ? [
              row(
                L("Preparation (working days)"),
                L(
                  "Needs {needed} ({withc} with contingency); {avail} available before Event Day 1",
                  {
                    needed: meta.preparation.neededDays,
                    withc: meta.preparation.neededWithContingencyDays,
                    avail: meta.preparation.availableDays,
                  }
                ) +
                  (readyInTimeText(meta.preparation, L)
                    ? `. ${readyInTimeText(meta.preparation, L)}`
                    : "")
              ),
            ]
          : []),
        row(L("Baseline finish"), meta.baselineFinish ?? L("n/a")),
        row(L("Forecast finish"), meta.forecastFinish ?? L("n/a")),
        ...(meta.buffer
          ? [
              row(
                L("Contingency buffer"),
                // After a baseline: what was set aside and what is left, in the words of every other export.
                meta.buffer.tailDays > 0 && meta.buffer.tailStart && meta.buffer.tailFinish
                  ? L("{days} ({tail} at the end: {start} to {finish})", {
                      days: bufferLeftText(meta.buffer, L) ?? bufferDays(meta.buffer.totalDays),
                      tail: meta.buffer.tailDays,
                      start: meta.buffer.tailStart,
                      finish: meta.buffer.tailFinish,
                    })
                  : (bufferLeftText(meta.buffer, L) ?? bufferDays(meta.buffer.totalDays))
              ),
            ]
          : []),
        row(L("Forecast vs baseline"), varianceText(meta.finishVarianceDays, L)),
        row(L("Overdue activities"), String(m.overdueCount)),
      ],
      {
        x: 3.1,
        y: 1.1,
        w: 6.4,
        colW: [2.7, 3.7],
        border: { type: "solid", color: COLORS.line, pt: 0.5 },
        rowH: 0.36,
      }
    );
    if (meta.ragReasons.length)
      s.addText(meta.ragReasons.map(t).join(" "), {
        x: 3.1,
        y: 3.8,
        w: 6.4,
        h: 1.2,
        fontFace: FONT,
        fontSize: 12,
        color: COLORS.muted,
        valign: "top",
        fit: "shrink",
      });
  }

  // 4. Milestone timeline.
  {
    const s = slide(L("Milestone timeline"), 4);
    const items = m.upcomingMilestones.filter((x) => x.date).slice(0, 6);
    if (items.length === 0) {
      s.addText(L("There are no upcoming milestones or gates."), {
        x: 0.5,
        y: 1.3,
        w: 9,
        h: 0.6,
        fontFace: FONT,
        fontSize: 16,
        color: COLORS.muted,
      });
    } else {
      const days = items.map((x) => Date.parse(`${x.date}T00:00:00Z`));
      const lo = Math.min(...days);
      const span = Math.max(1, Math.max(...days) - lo);
      s.addShape(pres.ShapeType.line, {
        x: 0.7,
        y: 1.7,
        w: 8.6,
        h: 0,
        line: { color: COLORS.head, width: 2 },
      });
      items.forEach((x, i) => {
        const cx = 0.7 + ((days[i] - lo) / span) * 8.6;
        s.addShape(pres.ShapeType.diamond, {
          x: cx - 0.13,
          y: 1.57,
          w: 0.26,
          h: 0.26,
          fill: { color: x.kind === "gate" ? COLORS.RED : COLORS.head },
          line: { color: COLORS.white },
        });
        s.addText(`${t(x.code)}\n${t(x.date)}`, {
          x: cx - 0.7,
          y: i % 2 ? 1.9 : 1.05,
          w: 1.4,
          h: 0.5,
          fontFace: FONT,
          fontSize: 9,
          align: "center",
          color: COLORS.ink,
        });
      });
      const head = ["WBS", "Milestone or gate", "Forecast", "Status"].map((h) => ({
        text: L(h),
        options: {
          bold: true,
          color: COLORS.white,
          fill: { color: COLORS.head },
          fontFace: FONT,
          fontSize: 11,
        },
      }));
      s.addTable(
        [
          head,
          ...items.map((x) =>
            [x.code, x.name, x.date ?? "", L(x.status.toLowerCase().replace(/_/g, " "))].map(
              (c) => ({
                text: t(c),
                options: { fontFace: FONT, fontSize: 11 },
              })
            )
          ),
        ],
        {
          x: 0.5,
          y: 2.7,
          w: 9,
          colW: [0.9, 5, 1.5, 1.6],
          border: { type: "solid", color: COLORS.line, pt: 0.5 },
        }
      );
    }
  }

  // 5. Progress by workstream (a native chart, readable by PowerPoint).
  {
    const s = slide(L("Progress by workstream"), 5);
    if (m.workstreams.length === 0) {
      s.addText(L("The plan has no workstreams yet."), {
        x: 0.5,
        y: 1.3,
        w: 9,
        h: 0.6,
        fontFace: FONT,
        fontSize: 16,
        color: COLORS.muted,
      });
    } else {
      const allZero = m.workstreams.every((w) => w.percentComplete === 0);
      // Every bar at 0% leaves a chart that is only an axis: say what that means in words.
      if (allZero)
        s.addText(
          m.workstreams.length === 1
            ? L("No work has started yet: the only workstream is at 0%.")
            : L("No work has started yet: all {n} workstreams are at 0%.", {
                n: m.workstreams.length,
              }),
          {
            x: 0.5,
            y: 4.75,
            w: 9,
            h: 0.45,
            fontFace: FONT,
            fontSize: 14,
            italic: true,
            color: COLORS.muted,
          }
        );
      s.addChart(
        pres.ChartType.bar,
        [
          {
            name: L("% complete"),
            labels: [...m.workstreams].reverse().map((w) => t(w.name)),
            values: [...m.workstreams].reverse().map((w) => w.percentComplete),
          },
        ],
        {
          x: 0.5,
          y: 1.05,
          w: 9,
          h: allZero ? 3.6 : 4.1,
          barDir: "bar",
          chartColors: [COLORS.head],
          valAxisMinVal: 0,
          valAxisMaxVal: 100,
          showValue: true,
          dataLabelFormatCode: "0",
          catAxisLabelFontSize: 12,
          valAxisLabelFontSize: 11,
          showLegend: false,
        }
      );
    }
  }

  // 6. Top risks.
  {
    const s = slide(L("Top risks"), 6);
    const open = topOpenRisks(m.risks, 6);
    if (open.length === 0) {
      // An empty register says so: "no open risks" would read as good news about a register nobody has filled in.
      const total = m.risks.length;
      s.addText(
        total === 0
          ? L(
              "Risk register is empty. Add the project's risks so this report can show the top ones."
            )
          : total === 1
            ? L("There are no open risks: the only risk in the register is closed.")
            : L("There are no open risks: all {n} risks in the register are closed.", { n: total }),
        {
          x: 0.5,
          y: 1.3,
          w: 9,
          h: 0.6,
          fontFace: FONT,
          fontSize: 16,
          color: COLORS.muted,
        }
      );
    } else {
      const head = ["Risk", "Score", "Level", "Mitigation", "Owner"].map((h) => ({
        text: L(h),
        options: {
          bold: true,
          color: COLORS.white,
          fill: { color: COLORS.head },
          fontFace: FONT,
          fontSize: 11,
        },
      }));
      s.addTable(
        [
          head,
          ...open.map((r) =>
            [
              r.title,
              String(r.score),
              L(r.levelLabel),
              r.mitigationActions,
              r.ownerRole || L("No owner"),
            ].map((c) => ({ text: t(c), options: { fontFace: FONT, fontSize: 10 } }))
          ),
        ],
        {
          x: 0.4,
          y: 1.05,
          w: 9.2,
          colW: [2.6, 0.7, 0.9, 3.7, 1.3],
          border: { type: "solid", color: COLORS.line, pt: 0.5 },
          autoPage: false,
        }
      );
    }
  }

  // 7. Decisions needed: the facts (a phrasing only where it kept every fact).
  {
    const s = slide(L("Decisions needed"), 7);
    if (decisions.length === 0)
      s.addText(L("No decisions are waiting."), {
        x: 0.5,
        y: 1.3,
        w: 9,
        h: 0.6,
        fontFace: FONT,
        fontSize: 18,
        color: COLORS.muted,
      });
    else
      s.addText(
        decisions.slice(0, 7).map((d) => ({
          text: t(d.text),
          options: {
            bullet: true,
            breakLine: true,
            fontFace: FONT,
            fontSize: 14,
            color: COLORS.ink,
            paraSpaceAfter: 6,
          },
        })),
        { x: 0.5, y: 1.05, w: 9, h: 4.1, valign: "top", fit: "shrink" }
      );
    if (decisions.length > 7)
      s.addText(
        L("and {n} more (see the project's Changes tab and dashboard).", {
          n: decisions.length - 7,
        }),
        {
          x: 0.5,
          y: 4.9,
          w: 9,
          h: 0.3,
          fontFace: FONT,
          fontSize: 11,
          color: COLORS.muted,
        }
      );
    s.addNotes(
      decisions.length === 0
        ? L("No decisions are waiting.")
        : `${L("Facts behind this slide:")}\n${decisions
            .map(
              (d) =>
                `- [${lang === "en" ? d.kind : L(DECISION_KIND_WORD[d.kind] ?? d.kind)}] ${t(d.fact)}`
            )
            .join("\n")}`
    );
  }

  // 8. Next steps.
  {
    const s = slide(L("Next steps"), 8);
    s.addText(bullets(text.nextSteps), {
      x: 0.5,
      y: 1.1,
      w: 9,
      h: 4,
      valign: "top",
      fit: "shrink",
    });
  }

  const out = await pres.write({ outputType: "nodebuffer" });
  return Buffer.from(out as ArrayBuffer);
}
