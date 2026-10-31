import type { ReactElement, ReactNode } from "react";
import {
  Document,
  Font,
  Image,
  Page,
  Polygon,
  Rect,
  StyleSheet,
  Svg,
  Text,
  View,
  Line,
  renderToBuffer,
} from "@react-pdf/renderer";
import { PREPARATION_COUNT_EXPLAINED, preparationCountText } from "@/lib/progress/feasibility-text";
import { balancedPages, raciHeaders } from "@/lib/exports/raci-layout";
import { stripControl } from "@/lib/exports/sanitize";
import type { ExportActivity, ExportModel } from "@/lib/exports/model";
import { predecessorText } from "@/lib/exports/tables";
import { addCalendarDays, type Day } from "@/lib/scheduler";
import { bufferText } from "@/lib/progress/buffer";

/**
 * The project plan as a PDF: cover, charter summary, scope, WBS, schedule with a Gantt snapshot, stakeholders,
 * RACI, risks, communication plan and a change log of APPROVED change requests (rejected, withdrawn and pending
 * ones are in the Excel Change Log, which is the audit copy).
 *
 * The cover and every page footer carry the baseline version and the export date. The text direction is a
 * parameter so an Arabic/right-to-left version can follow (an Arabic font and translated labels are Phase 10:
 * until then the document uses the built-in Latin fonts and English labels).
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

function Footer({ m, dir }: { m: ExportModel["meta"]; dir: Dir }) {
  const left = `${t(m.projectName)}  |  ${m.baselineVersion ? `Baseline v${m.baselineVersion}` : "No baseline yet"}  |  Exported ${m.exportDate}`;
  return (
    <View fixed style={[s.footer, { flexDirection: dir === "rtl" ? "row-reverse" : "row" }]}>
      <Text>{left}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  );
}

interface Col {
  header: string;
  weight: number;
  align?: "left" | "right" | "center";
}

function Table({ cols, rows, dir }: { cols: Col[]; rows: (string | number | null)[][]; dir: Dir }) {
  const flow = dir === "rtl" ? "row-reverse" : "row";
  return (
    <View>
      <View style={[s.headRow, { flexDirection: flow }]} wrap={false}>
        {cols.map((c, i) => (
          <Text key={i} style={[s.headCell, { flex: c.weight, textAlign: c.align ?? "left" }]}>
            {c.header}
          </Text>
        ))}
      </View>
      {rows.length === 0 && <Text style={[s.cell, s.muted]}>Nothing to list.</Text>}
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

const fmtMoney = (n: number | null, cur: string) =>
  n === null ? "Not set" : `${cur} ${n.toLocaleString("en-US")}`;

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <View style={s.fact}>
      <Text style={s.factKey}>{k}</Text>
      <Text style={{ flex: 1 }}>{t(v) || "Not set"}</Text>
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
      <Text style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>{t(m.organizationName)}</Text>
      <Text style={{ fontSize: 28, fontFamily: "Helvetica-Bold", color: C.head, marginBottom: 6 }}>
        {t(m.projectName)}
      </Text>
      <Text style={{ fontSize: 14, marginBottom: 40 }}>Project plan</Text>
      <View style={{ borderTopWidth: 1, borderTopColor: C.line, paddingTop: 14 }}>
        <Fact
          k="Baseline version"
          v={m.baselineVersion ? `Version ${m.baselineVersion}` : "No baseline yet"}
        />
        <Fact k="Export date" v={m.exportDate} />
        <Fact k="Project status" v={m.statusLabel} />
        <Fact k="Schedule health" v={m.rag ?? "Not tracked yet"} />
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
    return m.dateMode === "none" ? <Fact k="Fixed date" v="None (finish calculated)" /> : null;
  const range =
    m.eventFinish && m.eventFinish !== m.eventStart
      ? `${m.eventStart} to ${m.eventFinish} (${m.eventDayCount} days)`
      : m.eventStart;
  return <Fact k={m.eventLabel} v={range} />;
}

function Charter({ model, dir }: { model: ExportModel; dir: Dir }) {
  const m = model.meta;
  return (
    <Section title="Charter summary" m={m} dir={dir} landscape={false}>
      <Fact k="Project" v={m.projectName} />
      <Fact k="Type" v={m.projectType} />
      <Fact k="Scale" v={m.scale} />
      <Fact k="Project manager" v={m.projectManager} />
      <Fact k="Budget" v={fmtMoney(m.budgetAmount, m.currency)} />
      <Fact k="Earliest start" v={m.startDate ?? ""} />
      <EventFact m={m} />
      {m.dateMode !== "event" && <Fact k="Requested finish" v={m.requestedFinish ?? ""} />}
      {m.preparation && (
        <>
          <Fact k="Preparation (working days)" v={preparationCountText(m.preparation)} />
          <Text style={s.p}>{PREPARATION_COUNT_EXPLAINED}</Text>
        </>
      )}
      <Fact k="Baseline finish" v={m.baselineFinish ?? ""} />
      <Fact k="Forecast finish" v={m.forecastFinish ?? ""} />
      <Fact k="Contingency buffer" v={bufferText(m.buffer)} />
      <Text style={s.h2}>Purpose</Text>
      <Text style={s.p}>{t(m.description) || "No description."}</Text>
      <Text style={s.h2}>Constraints</Text>
      <Text style={s.p}>{t(m.constraints) || "None stated."}</Text>
      <Text style={s.h2}>Deliverables</Text>
      <Text style={s.p}>{t(m.deliverables) || "None stated."}</Text>
    </Section>
  );
}

function Scope({ model, dir }: { model: ExportModel; dir: Dir }) {
  return (
    <Section title="Scope" m={model.meta} dir={dir} landscape={false}>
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
              <Text style={s.muted}>and {deliverables.length - 12} more</Text>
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
    milestone: " (milestone)",
    gate: " (approval gate)",
  };
  return (
    <Section title="Work breakdown structure" m={model.meta} dir={dir} landscape={false}>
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
                  marginLeft: (a.depth - 1) * 12,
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
      "Project contingency buffer (end of project)",
      buf.tailDays,
      buf.tailStart,
      buf.tailFinish,
      model.meta.baselineBuffer?.tailFinish ?? "",
      "",
      "",
    ]);
  return (
    <Section title="Schedule" m={model.meta} dir={dir}>
      <Text style={[s.p, s.muted]}>
        Dates are working days on the project calendar. Baseline finish is from baseline version{" "}
        {model.meta.baselineVersion ?? "(none yet)"}. {bufferText(model.meta.buffer)}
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
  const out: { day: Day; label: string }[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(1);
  while (d.toISOString().slice(0, 10) <= to) {
    const day = d.toISOString().slice(0, 10);
    if (day >= from)
      out.push({
        day,
        label: d.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }),
      });
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

function GanttPages({ model, dir }: { model: ExportModel; dir: Dir }) {
  const acts = model.activities.filter((a) => a.kind !== "summary");
  const range = ganttRange(acts);
  if (!range) return null;
  const from = range.from;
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
          title={pi === 0 ? "Gantt snapshot" : "Gantt snapshot (continued)"}
          m={model.meta}
          dir={dir}
        >
          <Text style={[s.p, s.muted]}>
            Blue bars are the plan, grey bars the baseline, red bars the critical path, diamonds
            milestones and gates. The orange line is the export date.
          </Text>
          <View style={{ flexDirection: "row" }}>
            <View style={{ width: 200 }} />
            <Svg width={GANTT_W} height={14}>
              {ticks.map((tk) => (
                <Text key={tk.day} x={x(tk.day) + 2} y={10} style={{ fontSize: 6.5 }}>
                  {tk.label}
                </Text>
              ))}
            </Svg>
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
    <Section title="Stakeholders" m={model.meta} dir={dir}>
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
          x.isExternal ? "Yes" : "",
          x.power,
          x.interest,
          x.quadrant.toLowerCase().replace(/_/g, " "),
          x.attitude.toLowerCase(),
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
          title={pi === 0 ? "RACI matrix" : "RACI matrix (continued)"}
          m={model.meta}
          dir={dir}
        >
          {pi === 0 && (
            <Text style={[s.p, s.muted]}>
              R responsible, A accountable (one per activity), C consulted, I informed.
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
    <Section title="Risk register" m={model.meta} dir={dir}>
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
          r.levelLabel,
          r.strategy,
          r.mitigationActions,
          r.ownerRole,
          r.status,
        ])}
      />
    </Section>
  );
}

function Comms({ model, dir }: { model: ExportModel; dir: Dir }) {
  return (
    <Section title="Communication plan" m={model.meta} dir={dir}>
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
          c.stakeholder ? `${c.audience} (${c.stakeholder})` : c.audience,
          c.informationNeeded,
          c.format,
          c.frequency,
          c.channel,
          c.ownerRole,
        ])}
      />
    </Section>
  );
}

/** APPROVED requests only: the Excel Change Log is the full audit copy. */
export function approvedChanges(model: ExportModel) {
  return model.changes.filter((c) => c.status === "APPROVED");
}

function ChangeLog({ model, dir }: { model: ExportModel; dir: Dir }) {
  const approved = approvedChanges(model);
  return (
    <Section title="Change log" m={model.meta} dir={dir} landscape={false}>
      <Text style={[s.p, s.muted]}>
        Approved change requests, each of which created a new baseline version. Rejected, withdrawn
        and pending requests are listed in the Excel export.
      </Text>
      {approved.length === 0 && <Text style={s.p}>No change requests have been approved.</Text>}
      {approved.map((c) => (
        <View key={c.number} style={s.card} wrap={false}>
          <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 10 }}>
            #{c.number} {t(c.title)}
          </Text>
          <Text style={[s.p, s.muted]}>
            Approved by {t(c.decidedBy) || "n/a"} on {c.decidedAt.slice(0, 10)}, creating baseline
            version {c.resultingVersion ?? "n/a"}. Raised by {t(c.raisedBy) || "n/a"} on{" "}
            {c.raisedAt.slice(0, 10)}.
          </Text>
          <Text style={s.p}>Reason: {t(c.reason)}</Text>
          <Text style={s.p}>
            Finish: {c.finishBefore} to {c.finishAfter} (
            {c.finishShiftWorkingDays === 0
              ? "no change"
              : `${Math.abs(c.finishShiftWorkingDays)} working day${Math.abs(c.finishShiftWorkingDays) === 1 ? "" : "s"} ${c.finishShiftWorkingDays > 0 ? "later" : "earlier"}`}
            ).
            {c.activitiesAdded + c.activitiesRemoved > 0
              ? ` Activities: ${c.activitiesAdded} added, ${c.activitiesRemoved} removed.`
              : ""}
            {c.stakeholdersChanged + c.raciChanges > 0
              ? ` Stakeholders changed: ${c.stakeholdersChanged}; RACI assignments changed: ${c.raciChanges}.`
              : ""}
          </Text>
          {c.selfApproved && (
            <Text style={s.p}>
              Approved by the person who raised it. Justification: {t(c.selfApprovalReason)}
            </Text>
          )}
          {c.acknowledgementReason && (
            <Text style={s.p}>Finish date missed, acknowledged: {t(c.acknowledgementReason)}</Text>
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

export function PlanDocument({
  model,
  dir = "ltr",
}: {
  model: ExportModel;
  dir?: Dir;
}): ReactElement {
  const m = model.meta;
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

export async function buildPlanPdf(model: ExportModel, dir: Dir = "ltr"): Promise<Buffer> {
  return renderToBuffer(<PlanDocument model={model} dir={dir} />);
}
