import { Children, type ComponentProps, type ReactElement, type ReactNode } from "react";
import {
  Document,
  Font,
  Image,
  Page,
  Polygon,
  Rect,
  StyleSheet,
  Svg,
  Text as PdfText,
  View,
  Line,
  renderToBuffer,
} from "@react-pdf/renderer";
import { preparationCountText, preparationExplained } from "@/lib/progress/feasibility-text";
import { balancedPages, raciHeaders } from "@/lib/exports/raci-layout";
import { stripControl } from "@/lib/exports/sanitize";
import type { ExportActivity, ExportModel } from "@/lib/exports/model";
import { predecessorText } from "@/lib/exports/tables";
import { addCalendarDays, type Day } from "@/lib/scheduler";
import { bufferText } from "@/lib/progress/buffer";
import { exportDirOf, labeller, type ExportLang, type L } from "@/lib/exports/lang";
import { MONTHS_AR } from "@/lib/exports/labels-ar";
import {
  ARABIC_FEATURES,
  ARABIC_FONT,
  LRM,
  LATIN_FONT,
  LATIN_FONT_BOLD,
  registerArabicFonts,
  reshapeArabic,
  splitRuns,
} from "@/lib/exports/pdf/fonts";

/**
 * The project plan as a PDF: cover, charter summary, scope, WBS, schedule with a Gantt snapshot, stakeholders,
 * RACI, risks, communication plan and a change log of APPROVED change requests (rejected, withdrawn and pending
 * ones are in the Excel Change Log, which is the audit copy).
 *
 * The cover and every page footer carry the baseline version and the export date. The language is a parameter: English
 * (the built-in Latin fonts) or Arabic (right to left, the bundled Noto Sans Arabic, the fixed words from `labels-ar.ts`;
 * text written by people or built from figures stays as it is, and the Gantt snapshot keeps its left-to-right time axis).
 */

Font.registerHyphenationCallback((word) => [word]);

const C = {
  ink: "#14213d",
  muted: "#5b6577",
  line: "#d5dbe5",
  head: "#1f3a5f",
  band: "#f3f6fb",
  plan: "#2f6fb5",
  base: "#9aa6b8",
  crit: "#c0392b",
  today: "#e67e22",
};

const s = StyleSheet.create({
  page: {
    paddingTop: 36,
    paddingBottom: 44,
    paddingHorizontal: 30,
    fontFamily: "Helvetica",
    fontSize: 9,
    color: C.ink,
  },
  cover: { paddingHorizontal: 48, paddingTop: 80, fontFamily: "Helvetica", color: C.ink },
  h1: { fontSize: 18, fontFamily: "Helvetica-Bold", color: C.head, marginBottom: 8 },
  h2: { fontSize: 12, fontFamily: "Helvetica-Bold", color: C.head, marginTop: 10, marginBottom: 4 },
  muted: { color: C.muted },
  p: { marginBottom: 4, lineHeight: 1.35 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: C.line },
  headRow: { flexDirection: "row", backgroundColor: C.head },
  headCell: { color: "#ffffff", fontFamily: "Helvetica-Bold", padding: 3, fontSize: 8 },
  cell: { padding: 3, fontSize: 8 },
  footer: {
    position: "absolute",
    bottom: 18,
    left: 30,
    right: 30,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7.5,
    color: C.muted,
  },
  fact: { flexDirection: "row", marginBottom: 3 },
  factKey: { width: 130, fontFamily: "Helvetica-Bold" },
  card: { borderWidth: 0.5, borderColor: C.line, padding: 6, marginBottom: 6 },
});

const t = (v: string | number | null | undefined) =>
  stripControl(v === null || v === undefined ? "" : String(v));

type Dir = "ltr" | "rtl";

type TextProps = ComponentProps<typeof PdfText>;

/** react-pdf styles may be an object or a nested array of them. */
function flat(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flat));
  return style && typeof style === "object" ? (style as Record<string, unknown>) : {};
}

/** "Sponsors (Project Sponsor)", but never "Venue Manager (Venue Manager)": the stakeholder is named only when it adds something. */
export function audienceText(audience: string, stakeholder: string): string {
  const same = audience.trim().toLowerCase() === stakeholder.trim().toLowerCase();
  return stakeholder && !same ? `${audience} (${stakeholder})` : audience;
}

/** APPROVED requests only: the Excel Change Log is the full audit copy. */
export function approvedChanges(model: ExportModel) {
  return model.changes.filter((c) => c.status === "APPROVED");
}

/**
 * Builds the document. The language is a closure variable of every component below (no React context: this module is
 * imported from server components, whose build has no createContext).
 */
function buildDocument(model: ExportModel, lang: ExportLang): ReactElement {
  const dir: Dir = exportDirOf(lang);
  const L: L = labeller(lang);
  const m = model.meta;

  /**
   * The Text of this document. In English it is react-pdf's Text. In Arabic, a plain string is split into runs and each run
   * is set in the font file that has its letters, and left/right alignment is mirrored (text is right-aligned by default).
   * SVG text (it has an x) and text with a render function (page numbers) are left alone.
   */
  function Text(props: TextProps) {
    if (lang !== "ar" || "x" in props || typeof props.render === "function")
      return <PdfText {...props} />;
    const style = flat(props.style);
    const bold = String(style.fontFamily ?? "").includes("Bold");
    const align =
      style.textAlign === "right" ? "left" : style.textAlign === "center" ? "center" : "right";
    const weight = bold ? ({ fontWeight: 700 } as const) : {};
    const runs = (text: string, ci: number): ReactElement[] =>
      splitRuns(text).map((r, i, all) => (
        <PdfText
          key={`${ci}-${i}`}
          style={
            r.arabic
              ? { fontFamily: ARABIC_FONT, fontFeatureSettings: ARABIC_FEATURES, ...weight }
              : { fontFamily: bold ? LATIN_FONT_BOLD : LATIN_FONT }
          }
        >
          {/* Digits that follow an Arabic word are "Arabic numbers" to the bidi rules, which makes a date's hyphens
              neutral and writes 2027-05-22 as 22-05-2027: a left-to-right mark keeps them European. The mark is the
              LAST character of the Arabic run before the date (the Arabic font has a glyph for it; Helvetica has not,
              and it showed as a stray "(cid:14)" before every date). */}
          {r.arabic
            ? reshapeArabic(r.text) +
              (i + 1 < all.length && !all[i + 1].arabic && /\d[-:]\d/.test(all[i + 1].text)
                ? LRM
                : "")
            : r.text}
        </PdfText>
      ));
    const kids: ReactNode[] = Children.toArray(props.children).flatMap((c, ci): ReactNode[] =>
      typeof c === "string" || typeof c === "number" ? runs(String(c), ci) : [c]
    );
    return (
      <PdfText
        {...props}
        style={[
          props.style as never,
          {
            fontFamily: ARABIC_FONT,
            fontFeatureSettings: ARABIC_FEATURES,
            textAlign: align,
            ...weight,
          },
        ]}
      >
        {kids as never}
      </PdfText>
    );
  }

  function Footer({ m, dir }: { m: ExportModel["meta"]; dir: Dir }) {
    const left = `${t(m.projectName)}  |  ${m.baselineVersion ? L("Baseline v{n}", { n: m.baselineVersion }) : L("No baseline yet")}  |  ${L("Exported {date}", { date: m.exportDate })}`;
    return (
      <View fixed style={[s.footer, { flexDirection: dir === "rtl" ? "row-reverse" : "row" }]}>
        <Text>{left}</Text>
        {lang === "ar" ? (
          <View style={{ flexDirection: "row-reverse" }}>
            <Text>{L("Page")} </Text>
            <PdfText
              style={{ fontFamily: LATIN_FONT }}
              render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
            />
          </View>
        ) : (
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        )}
      </View>
    );
  }

  interface Col {
    header: string;
    weight: number;
    align?: "left" | "right" | "center";
  }

  function Table({
    cols,
    rows,
    dir,
  }: {
    cols: Col[];
    rows: (string | number | null)[][];
    dir: Dir;
  }) {
    const flow = dir === "rtl" ? "row-reverse" : "row";
    return (
      <View>
        <View style={[s.headRow, { flexDirection: flow }]} wrap={false}>
          {cols.map((c, i) => (
            <Text key={i} style={[s.headCell, { flex: c.weight, textAlign: c.align ?? "left" }]}>
              {L(c.header)}
            </Text>
          ))}
        </View>
        {rows.length === 0 && <Text style={[s.cell, s.muted]}>{L("Nothing to list.")}</Text>}
        {rows.map((r, ri) => (
          <View
            key={ri}
            style={[s.row, { flexDirection: flow, backgroundColor: ri % 2 ? C.band : "#ffffff" }]}
            wrap={false}
          >
            {cols.map((c, ci) => (
              <Text key={ci} style={[s.cell, { flex: c.weight, textAlign: c.align ?? "left" }]}>
                {t(r[ci])}
              </Text>
            ))}
          </View>
        ))}
      </View>
    );
  }

  function Section({
    title,
    children,
    m,
    dir,
    landscape = true,
  }: {
    title: string;
    children: ReactNode;
    m: ExportModel["meta"];
    dir: Dir;
    landscape?: boolean;
  }) {
    return (
      <Page size="A4" orientation={landscape ? "landscape" : "portrait"} style={s.page}>
        <Text style={s.h1}>{title}</Text>
        {children}
        <Footer m={m} dir={dir} />
      </Page>
    );
  }

  const fmtMoney = (n: number | null, cur: string, notSet: string) =>
    n === null ? notSet : `${cur} ${n.toLocaleString("en-US")}`;

  function Fact({ k, v }: { k: string; v: string }) {
    return (
      <View style={[s.fact, { flexDirection: lang === "ar" ? "row-reverse" : "row" }]}>
        <Text style={s.factKey}>{L(k)}</Text>
        <Text style={{ flex: 1 }}>{t(v) || L("Not set")}</Text>
      </View>
    );
  }

  function logoSource(url: string | null): string | null {
    // react-pdf draws PNG and JPEG; anything else (WebP) is left off rather than failing the export.
    return url && /^data:image\/(png|jpeg);base64,/.test(url) ? url : null;
  }

  function Cover({ model, dir }: { model: ExportModel; dir: Dir }) {
    const m = model.meta;
    const logo = logoSource(m.logoDataUrl);
    return (
      <Page size="A4" style={s.cover}>
        {logo && (
          // react-pdf's Image draws into the PDF; it is not an HTML <img>, so it has no alt attribute.
          // eslint-disable-next-line jsx-a11y/alt-text
          <Image
            src={logo}
            style={{
              width: 120,
              marginBottom: 24,
              objectFit: "contain",
              alignSelf: dir === "rtl" ? "flex-end" : "flex-start",
            }}
          />
        )}
        <Text style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>
          {t(m.organizationName)}
        </Text>
        <Text
          style={{ fontSize: 28, fontFamily: "Helvetica-Bold", color: C.head, marginBottom: 6 }}
        >
          {t(m.projectName)}
        </Text>
        <Text style={{ fontSize: 14, marginBottom: 40 }}>{L("Project plan")}</Text>
        <View style={{ borderTopWidth: 1, borderTopColor: C.line, paddingTop: 14 }}>
          <Fact
            k="Baseline version"
            v={
              m.baselineVersion ? L("Version {n}", { n: m.baselineVersion }) : L("No baseline yet")
            }
          />
          <Fact k="Export date" v={m.exportDate} />
          <Fact k="Project status" v={L(m.statusLabel)} />
          <Fact k="Schedule health" v={m.rag ? L(m.rag) : L("Not tracked yet")} />
          <Fact k="Earliest start" v={m.startDate ?? ""} />
          <EventFact m={m} />
          {m.dateMode !== "event" && <Fact k="Requested finish" v={m.requestedFinish ?? ""} />}
          <Fact k="Forecast finish" v={m.forecastFinish ?? ""} />
        </View>
        <Footer m={m} dir={dir} />
      </Page>
    );
  }

  /** The event dates, or a note that there is no fixed date. */
  function EventFact({ m }: { m: ExportModel["meta"] }) {
    if (!m.eventStart)
      return m.dateMode === "none" ? (
        <Fact k="Fixed date" v={L("None (finish calculated)")} />
      ) : null;
    const range =
      m.eventFinish && m.eventFinish !== m.eventStart
        ? L("{start} to {finish} ({n} days)", {
            start: m.eventStart,
            finish: m.eventFinish,
            n: m.eventDayCount,
          })
        : m.eventStart;
    return <Fact k={m.eventLabel} v={range} />;
  }

  function Charter({ model, dir }: { model: ExportModel; dir: Dir }) {
    const m = model.meta;
    return (
      <Section title={L("Charter summary")} m={m} dir={dir} landscape={false}>
        <Fact k="Project" v={m.projectName} />
        <Fact k="Type" v={L(m.projectType)} />
        <Fact k="Scale" v={L(m.scale)} />
        <Fact k="Project manager" v={m.projectManager} />
        <Fact k="Budget" v={fmtMoney(m.budgetAmount, m.currency, L("Not set"))} />
        <Fact k="Earliest start" v={m.startDate ?? ""} />
        <EventFact m={m} />
        {m.dateMode !== "event" && <Fact k="Requested finish" v={m.requestedFinish ?? ""} />}
        {m.preparation && (
          <>
            <Fact k="Preparation (working days)" v={preparationCountText(m.preparation, L)} />
            <Text style={s.p}>{preparationExplained(L)}</Text>
          </>
        )}
        <Fact k="Baseline finish" v={m.baselineFinish ?? ""} />
        <Fact k="Forecast finish" v={m.forecastFinish ?? ""} />
        <Fact k="Contingency buffer" v={bufferText(m.buffer, L)} />
        <Text style={s.h2}>{L("Purpose")}</Text>
        <Text style={s.p}>{t(m.description) || L("No description.")}</Text>
        <Text style={s.h2}>{L("Constraints")}</Text>
        <Text style={s.p}>{t(m.constraints) || L("None stated.")}</Text>
        <Text style={s.h2}>{L("Deliverables")}</Text>
        <Text style={s.p}>{t(m.deliverables) || L("None stated.")}</Text>
      </Section>
    );
  }

  function Scope({ model, dir }: { model: ExportModel; dir: Dir }) {
    return (
      <Section title={L("Scope")} m={model.meta} dir={dir} landscape={false}>
        {model.workstreams.map((w) => {
          const deliverables = model.activities.filter(
            (a) => a.workstreamId === w.id && a.deliverable.trim()
          );
          return (
            <View key={w.id} style={s.card} wrap={false}>
              <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 10 }}>{t(w.name)}</Text>
              {w.description ? <Text style={[s.p, s.muted]}>{t(w.description)}</Text> : null}
              {deliverables.slice(0, 12).map((a) => (
                <Text key={a.id} style={{ fontSize: 8.5 }}>
                  {"- "}
                  {t(a.deliverable)} ({a.code})
                </Text>
              ))}
              {deliverables.length > 12 && (
                <Text style={s.muted}>{L("and {n} more", { n: deliverables.length - 12 })}</Text>
              )}
            </View>
          );
        })}
      </Section>
    );
  }

  function Wbs({ model, dir }: { model: ExportModel; dir: Dir }) {
    const marks: Record<ExportActivity["kind"], string> = {
      summary: "",
      task: "",
      milestone: L(" (milestone)"),
      gate: L(" (approval gate)"),
    };
    return (
      <Section title={L("Work breakdown structure")} m={model.meta} dir={dir} landscape={false}>
        {model.workstreams.map((w, i) => (
          <View key={w.id}>
            <Text style={s.h2}>
              {i + 1}. {t(w.name)}
            </Text>
            {model.activities
              .filter((a) => a.workstreamId === w.id)
              .map((a) => (
                <Text
                  key={a.id}
                  style={{
                    [dir === "rtl" ? "marginRight" : "marginLeft"]: (a.depth - 1) * 12,
                    marginBottom: 1.5,
                    fontFamily: a.kind === "summary" ? "Helvetica-Bold" : "Helvetica",
                  }}
                  wrap={false}
                >
                  {a.code} {t(a.name)}
                  {marks[a.kind]}
                </Text>
              ))}
          </View>
        ))}
      </Section>
    );
  }

  function Schedule({ model, dir }: { model: ExportModel; dir: Dir }) {
    const rows = model.activities.map((a) => [
      a.code,
      a.name,
      a.durationDays || (a.kind === "milestone" || a.kind === "gate" ? 0 : ""),
      a.plannedStart ?? "",
      a.plannedFinish ?? "",
      a.baselineFinish ?? "",
      `${a.percentComplete}%`,
      a.predecessors.map(predecessorText).join(", "),
    ]);
    // The contingency carried at the end of the project, so the finish quoted everywhere is accounted for.
    const buf = model.meta.buffer;
    if (buf && buf.tailDays > 0 && buf.tailStart && buf.tailFinish)
      rows.push([
        "",
        L("Project contingency buffer (end of project)"),
        buf.tailDays,
        buf.tailStart,
        buf.tailFinish,
        model.meta.baselineBuffer?.tailFinish ?? "",
        "",
        "",
      ]);
    return (
      <Section title={L("Schedule")} m={model.meta} dir={dir}>
        <Text style={[s.p, s.muted]}>
          {L(
            "Dates are working days on the project calendar. Baseline finish is from baseline version {v}.",
            {
              v: model.meta.baselineVersion ?? L("(none yet)"),
            }
          )}{" "}
          {bufferText(model.meta.buffer, L)}
        </Text>
        <Table
          dir={dir}
          cols={[
            { header: "WBS", weight: 0.7 },
            { header: "Activity", weight: 3.6 },
            { header: "Days", weight: 0.5, align: "right" },
            { header: "Start", weight: 1 },
            { header: "Finish", weight: 1 },
            { header: "Baseline finish", weight: 1 },
            { header: "Done", weight: 0.6, align: "right" },
            { header: "Predecessors", weight: 1.6 },
          ]}
          rows={rows}
        />
      </Section>
    );
  }

  const GANTT_ROWS_PER_PAGE = 28;
  const GANTT_W = 540;
  const ROW_H = 14;

  function ganttRange(acts: ExportActivity[]): { from: Day; to: Day } | null {
    const days = acts
      .flatMap((a) => [a.plannedStart, a.plannedFinish, a.baselineStart, a.baselineFinish])
      .filter((d): d is Day => !!d)
      .sort();
    if (days.length === 0) return null;
    return { from: days[0], to: days.at(-1)! };
  }

  const daysBetween = (a: Day, b: Day) =>
    Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

  function monthTicks(from: Day, to: Day) {
    // The year in full: "Apr 27" reads as the 27th of April.
    const label = (d: Date) =>
      lang === "ar"
        ? `${MONTHS_AR[d.getUTCMonth()]} ${d.getUTCFullYear()}`
        : d.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
    const out: { day: Day; label: string }[] = [];
    const d = new Date(`${from}T00:00:00Z`);
    // The chart starts on the project's first day, which is rarely the 1st of a month: that month is named at the start
    // of the chart (it used to have no name at all), unless the next month begins so soon that the two names would overlap.
    if (d.getUTCDate() !== 1) {
      const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
      if ((next - d.getTime()) / 86_400_000 >= 10) out.push({ day: from, label: label(d) });
    }
    d.setUTCDate(1);
    while (d.toISOString().slice(0, 10) <= to) {
      const day = d.toISOString().slice(0, 10);
      if (day >= from) out.push({ day, label: label(d) });
      d.setUTCMonth(d.getUTCMonth() + 1);
    }
    return out;
  }

  function GanttPages({ model, dir }: { model: ExportModel; dir: Dir }) {
    const acts = model.activities.filter((a) => a.kind !== "summary");
    const range = ganttRange(acts);
    if (!range) return null;
    // From the project's own start (the earliest start), or the first dated activity if that is earlier.
    const from =
      model.meta.startDate && model.meta.startDate < range.from ? model.meta.startDate : range.from;
    const total = Math.max(1, daysBetween(from, addCalendarDays(range.to, 1)));
    const x = (d: Day) => (daysBetween(from, d) / total) * GANTT_W;
    const ticks = monthTicks(from, range.to);
    const pages: ExportActivity[][] = [];
    for (let i = 0; i < acts.length; i += GANTT_ROWS_PER_PAGE)
      pages.push(acts.slice(i, i + GANTT_ROWS_PER_PAGE));
    const today =
      model.meta.exportDate >= from && model.meta.exportDate <= range.to
        ? x(model.meta.exportDate)
        : null;
    return (
      <>
        {pages.map((chunk, pi) => (
          <Section
            key={pi}
            title={pi === 0 ? L("Gantt snapshot") : L("Gantt snapshot (continued)")}
            m={model.meta}
            dir={dir}
          >
            <Text style={[s.p, s.muted]}>
              {L(
                "Blue bars are the plan, grey bars the baseline, red bars the critical path, diamonds milestones and gates. The orange line is the export date."
              )}
            </Text>
            <View style={{ flexDirection: "row" }}>
              <View style={{ width: 200 }} />
              {lang === "ar" ? (
                // SVG text cannot use the Arabic font setup: the month names are ordinary text, placed by hand.
                <View style={{ width: GANTT_W, height: 14, position: "relative" }}>
                  {ticks.map((tk) => (
                    <Text
                      key={tk.day}
                      style={{ position: "absolute", left: x(tk.day) + 2, top: 2, fontSize: 6.5 }}
                    >
                      {tk.label}
                    </Text>
                  ))}
                </View>
              ) : (
                <Svg width={GANTT_W} height={14}>
                  {ticks.map((tk) => (
                    <Text key={tk.day} x={x(tk.day) + 2} y={10} style={{ fontSize: 6.5 }}>
                      {tk.label}
                    </Text>
                  ))}
                </Svg>
              )}
            </View>
            {chunk.map((a) => (
              <View
                key={a.id}
                style={{
                  flexDirection: "row",
                  height: ROW_H,
                  alignItems: "center",
                  borderBottomWidth: 0.3,
                  borderBottomColor: C.line,
                }}
                wrap={false}
              >
                <Text style={{ width: 200, fontSize: 7.5 }}>
                  {a.code} {t(a.name).slice(0, 48)}
                </Text>
                <Svg width={GANTT_W} height={ROW_H}>
                  {ticks.map((tk) => (
                    <Line
                      key={tk.day}
                      x1={x(tk.day)}
                      y1={0}
                      x2={x(tk.day)}
                      y2={ROW_H}
                      strokeWidth={0.3}
                      stroke={C.line}
                    />
                  ))}
                  {a.baselineStart && a.baselineFinish && (
                    <Rect
                      x={x(a.baselineStart)}
                      y={9}
                      width={Math.max(
                        2,
                        x(addCalendarDays(a.baselineFinish, 1)) - x(a.baselineStart)
                      )}
                      height={2.5}
                      fill={C.base}
                    />
                  )}
                  {a.plannedFinish &&
                    (a.kind === "milestone" || a.kind === "gate" ? (
                      <Polygon
                        points={`${x(a.plannedFinish) + 2},1 ${x(a.plannedFinish) + 6},5.5 ${x(a.plannedFinish) + 2},10 ${x(a.plannedFinish) - 2},5.5`}
                        fill={a.isCritical ? C.crit : C.head}
                      />
                    ) : (
                      a.plannedStart && (
                        <Rect
                          x={x(a.plannedStart)}
                          y={2}
                          width={Math.max(
                            2,
                            x(addCalendarDays(a.plannedFinish, 1)) - x(a.plannedStart)
                          )}
                          height={6}
                          fill={a.isCritical ? C.crit : C.plan}
                        />
                      )
                    ))}
                  {today !== null && (
                    <Line
                      x1={today}
                      y1={0}
                      x2={today}
                      y2={ROW_H}
                      strokeWidth={0.8}
                      stroke={C.today}
                    />
                  )}
                </Svg>
              </View>
            ))}
          </Section>
        ))}
      </>
    );
  }

  function Stakeholders({ model, dir }: { model: ExportModel; dir: Dir }) {
    return (
      <Section title={L("Stakeholders")} m={model.meta} dir={dir}>
        <Table
          dir={dir}
          cols={[
            { header: "Stakeholder", weight: 1.6 },
            { header: "Role", weight: 1.4 },
            { header: "Ext.", weight: 0.4 },
            { header: "Power", weight: 0.5, align: "right" },
            { header: "Interest", weight: 0.5, align: "right" },
            { header: "Quadrant", weight: 1.1 },
            { header: "Attitude", weight: 0.8 },
            { header: "Engagement strategy", weight: 3 },
          ]}
          rows={model.stakeholders.map((x) => [
            x.name,
            x.roleTitle,
            x.isExternal ? L("Yes") : "",
            x.power,
            x.interest,
            L(x.quadrant.toLowerCase().replace(/_/g, " ")),
            L(x.attitude.toLowerCase()),
            x.engagementStrategy,
          ])}
        />
      </Section>
    );
  }

  const RACI_PER_PAGE = 30;

  function Raci({ model, dir }: { model: ExportModel; dir: Dir }) {
    const sts = model.raci.stakeholders;
    const headers = raciHeaders(sts.map((x) => x.name));
    const legend = headers.filter((h) => h.full !== null);
    // Pages are balanced so the last one is never a single orphan row.
    const pages = balancedPages(model.raci.activities, RACI_PER_PAGE);
    return (
      <>
        {pages.map((chunk, pi) => (
          <Section
            key={pi}
            title={pi === 0 ? L("RACI matrix") : L("RACI matrix (continued)")}
            m={model.meta}
            dir={dir}
          >
            {pi === 0 && (
              <Text style={[s.p, s.muted]}>
                {L("R responsible, A accountable (one per activity), C consulted, I informed.")}
              </Text>
            )}
            <Table
              dir={dir}
              cols={[
                { header: "WBS", weight: 0.6 },
                { header: "Activity", weight: 3 },
                ...sts.map((x, i) => ({
                  header: headers[i].label,
                  weight: 0.8,
                  align: "center" as const,
                })),
              ]}
              rows={chunk.map((a) => [
                a.code,
                a.name,
                ...sts.map((x) => model.raci.letters[`${a.id}|${x.id}`] ?? ""),
              ])}
            />
            {pi === pages.length - 1 && legend.length > 0 && (
              <Text style={[s.p, s.muted]}>
                {legend.map((h) => `${h.label} = ${h.full}`).join("; ")}
              </Text>
            )}
          </Section>
        ))}
      </>
    );
  }

  function Risks({ model, dir }: { model: ExportModel; dir: Dir }) {
    return (
      <Section title={L("Risk register")} m={model.meta} dir={dir}>
        <Table
          dir={dir}
          cols={[
            { header: "Risk", weight: 2 },
            { header: "L", weight: 0.3, align: "right" },
            { header: "I", weight: 0.3, align: "right" },
            { header: "Score", weight: 0.5, align: "right" },
            { header: "Level", weight: 0.7 },
            { header: "Strategy", weight: 0.8 },
            { header: "Mitigation", weight: 3 },
            { header: "Owner", weight: 1 },
            { header: "Status", weight: 0.8 },
          ]}
          rows={model.risks.map((r) => [
            r.title,
            r.likelihood,
            r.impact,
            r.score,
            L(r.levelLabel),
            L(r.strategy),
            r.mitigationActions,
            r.ownerRole.trim() || L("No owner"),
            L(r.status),
          ])}
        />
      </Section>
    );
  }

  function Comms({ model, dir }: { model: ExportModel; dir: Dir }) {
    return (
      <Section title={L("Communication plan")} m={model.meta} dir={dir}>
        <Table
          dir={dir}
          cols={[
            { header: "Audience", weight: 1.5 },
            { header: "Information needed", weight: 2.6 },
            { header: "Format", weight: 1 },
            { header: "Frequency", weight: 0.9 },
            { header: "Channel", weight: 0.9 },
            { header: "Owner", weight: 1.1 },
          ]}
          rows={model.comms.map((c) => [
            audienceText(c.audience, c.stakeholder),
            c.informationNeeded,
            c.format,
            L(c.frequency),
            c.channel,
            c.ownerRole,
          ])}
        />
      </Section>
    );
  }

  function ChangeLog({ model, dir }: { model: ExportModel; dir: Dir }) {
    const approved = approvedChanges(model);
    return (
      <Section title={L("Change log")} m={model.meta} dir={dir} landscape={false}>
        <Text style={[s.p, s.muted]}>
          {L(
            "Approved change requests, each of which created a new baseline version. Rejected, withdrawn and pending requests are listed in the Excel export."
          )}
        </Text>
        {approved.length === 0 && (
          <Text style={s.p}>{L("No change requests have been approved.")}</Text>
        )}
        {approved.map((c) => (
          <View key={c.number} style={s.card} wrap={false}>
            <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 10 }}>
              #{c.number} {t(c.title)}
            </Text>
            <Text style={[s.p, s.muted]}>
              {L(
                "Approved by {by} on {date}, creating baseline version {v}. Raised by {raised} on {raisedOn}.",
                {
                  by: t(c.decidedBy) || L("n/a"),
                  date: c.decidedAt.slice(0, 10),
                  v: c.resultingVersion ?? L("n/a"),
                  raised: t(c.raisedBy) || L("n/a"),
                  raisedOn: c.raisedAt.slice(0, 10),
                }
              )}
            </Text>
            <Text style={s.p}>{L("Reason: {reason}", { reason: t(c.reason) })}</Text>
            <Text style={s.p}>
              {L("Finish: {a} to {b} ({shift}).", {
                a: c.finishBefore,
                b: c.finishAfter,
                shift:
                  c.finishShiftWorkingDays === 0
                    ? L("no change")
                    : L(
                        `{n} working day${Math.abs(c.finishShiftWorkingDays) === 1 ? "" : "s"} ${c.finishShiftWorkingDays > 0 ? "later" : "earlier"}`,
                        { n: Math.abs(c.finishShiftWorkingDays) }
                      ),
              })}
              {c.activitiesAdded + c.activitiesRemoved > 0
                ? L(" Activities: {a} added, {r} removed.", {
                    a: c.activitiesAdded,
                    r: c.activitiesRemoved,
                  })
                : ""}
              {c.stakeholdersChanged + c.raciChanges > 0
                ? L(" Stakeholders changed: {s}; RACI assignments changed: {r}.", {
                    s: c.stakeholdersChanged,
                    r: c.raciChanges,
                  })
                : ""}
            </Text>
            {c.selfApproved && (
              <Text style={s.p}>
                {L("Approved by the person who raised it. Justification: {r}", {
                  r: t(c.selfApprovalReason),
                })}
              </Text>
            )}
            {c.acknowledgementReason && (
              <Text style={s.p}>
                {L("Finish date missed, acknowledged: {r}", { r: t(c.acknowledgementReason) })}
              </Text>
            )}
            {c.summary.map((line, i) => (
              <Text key={i} style={{ fontSize: 8.5 }}>
                {"- "}
                {t(line)}
              </Text>
            ))}
          </View>
        ))}
      </Section>
    );
  }

  return (
    <Document
      title={`${t(m.projectName)} - project plan`}
      author={t(m.organizationName) || "PMO Planner"}
      subject={`${m.baselineVersion ? `Baseline version ${m.baselineVersion}` : "No baseline yet"}, exported ${m.exportDate}`}
      creator="PMO Planner"
      producer="PMO Planner"
    >
      <Cover model={model} dir={dir} />
      <Charter model={model} dir={dir} />
      <Scope model={model} dir={dir} />
      <Wbs model={model} dir={dir} />
      <Schedule model={model} dir={dir} />
      <GanttPages model={model} dir={dir} />
      <Stakeholders model={model} dir={dir} />
      <Raci model={model} dir={dir} />
      <Risks model={model} dir={dir} />
      <Comms model={model} dir={dir} />
      <ChangeLog model={model} dir={dir} />
    </Document>
  );
}

export function PlanDocument({
  model,
  lang = "en",
}: {
  model: ExportModel;
  lang?: ExportLang;
}): ReactElement {
  return buildDocument(model, lang);
}

export async function buildPlanPdf(model: ExportModel, lang: ExportLang = "en"): Promise<Buffer> {
  if (lang === "ar") registerArabicFonts();
  return renderToBuffer(<PlanDocument model={model} lang={lang} />);
}
