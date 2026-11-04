import { roleKey } from "@/lib/stakeholders/model";
import type { TailorTemplateOutput } from "@/lib/ai/schema/templates";
import { parseTemplateContent, type TemplateActivity, type TemplateContent } from "./schema";

/**
 * Applies a model's proposed CHANGES to a template, with rules the model cannot argue with.
 *
 * - The model addresses work by the template's keys only; a key that is not in the template is ignored (and said so).
 * - Work that the system owns is untouchable: PMBOK standard items, gates, event days, and the work placed relative to the
 *   event (set-up, readiness review, tear-down). It can be neither renamed, nor re-timed, nor removed.
 * - Only durations, names, removals and additions exist: there is no field for a date, a person or a link type, so the
 *   model cannot set one. Durations are put in order (optimistic <= most likely <= pessimistic). Added work follows the
 *   work it names (finish-to-start, no lag) and gets a role from the template's roles, else the Project Manager.
 * - Removing work reconnects its successors to its predecessors, and drops it from the RACI and the risks.
 * - The result is validated by the strict template schema again, so a bad change can never produce a template that does
 *   not load.
 * Pure: no database, no AI, no dates.
 */
export interface TailorReport {
  content: TemplateContent;
  /** What was done and what was refused, in words a person can read. */
  notes: string[];
  counts: { renamed: number; retimed: number; removed: number; added: number; ignored: number };
}

const KEY = /^[A-Za-z0-9_-]{1,40}$/;
const EMAIL = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/;

/** Work the system owns: it is never renamed, re-timed or removed by a model. */
export const isSystemOwned = (a: TemplateActivity): boolean =>
  !!a.standardKey || a.isGate || !!a.eventDay || a.heldToLastEventDay || a.finishBeforeEvent;

const ordered = (o: number, m: number, p: number): [number, number, number] => {
  const [a, b, c] = [o, m, p]
    .map((n) => Math.max(0, Math.round(n * 10) / 10))
    .sort((x, y) => x - y);
  return [a, b, c];
};

export function applyTailoring(original: TemplateContent, out: TailorTemplateOutput): TailorReport {
  const content: TemplateContent = structuredClone(original);
  const notes: string[] = [];
  const counts = { renamed: 0, retimed: 0, removed: 0, added: 0, ignored: 0 };
  const ignore = (why: string) => {
    counts.ignored++;
    notes.push(why);
  };
  const byKey = () => new Map(content.activities.map((a) => [a.key, a]));
  const parents = new Set(content.activities.map((a) => a.parentKey).filter((k) => !!k));

  for (const r of out.rename) {
    const a = byKey().get(r.key);
    const name = r.name.trim().replace(/\s+/g, " ");
    if (!a) ignore(`Rename ignored: no activity "${r.key}".`);
    else if (isSystemOwned(a))
      ignore(`"${a.name}" is a standard or event item and keeps its name.`);
    else if (EMAIL.test(name)) ignore(`A name with an e-mail address was ignored.`);
    else if (name && name !== a.name) {
      a.name = name.slice(0, 200);
      counts.renamed++;
    }
  }

  for (const d of out.durations) {
    const a = byKey().get(d.key);
    if (!a) ignore(`Duration ignored: no activity "${d.key}".`);
    else if (a.isGate || a.isMilestone || a.eventDay || a.heldToLastEventDay)
      ignore(`"${a.name}" has a fixed length and keeps it.`);
    else {
      const [o, m, p] = ordered(d.durationO, d.durationM, d.durationP);
      if (o !== a.durationO || m !== a.durationM || p !== a.durationP) {
        [a.durationO, a.durationM, a.durationP] = [o, m, p];
        counts.retimed++;
      }
    }
  }

  for (const key of [...new Set(out.remove)]) {
    const a = byKey().get(key);
    if (!a) {
      ignore(`Removal ignored: no activity "${key}".`);
      continue;
    }
    if (isSystemOwned(a) || a.isMilestone) {
      ignore(`"${a.name}" cannot be removed.`);
      continue;
    }
    if (parents.has(a.key)) {
      ignore(`"${a.name}" has sub-activities and cannot be removed.`);
      continue;
    }
    const left = content.activities.filter(
      (x) => x.workstreamKey === a.workstreamKey && x.key !== key
    );
    if (left.length === 0) {
      ignore(`"${a.name}" is the last activity of its workstream and stays.`);
      continue;
    }
    // Reconnect: whatever waited for it now waits for what it waited for.
    for (const s of content.activities) {
      const link = s.dependencies.find((d) => d.predecessorKey === key);
      if (!link) continue;
      const rest = s.dependencies.filter((d) => d.predecessorKey !== key);
      for (const inherited of a.dependencies) {
        if (inherited.predecessorKey === s.key) continue;
        if (!rest.some((d) => d.predecessorKey === inherited.predecessorKey))
          rest.push({ ...inherited });
      }
      s.dependencies = rest;
    }
    content.activities = content.activities.filter((x) => x.key !== key);
    content.raci = content.raci.filter((c) => c.activityKey !== key);
    for (const r of content.risks) r.activityKeys = r.activityKeys.filter((k) => k !== key);
    counts.removed++;
  }

  const roles = new Map(content.stakeholders.map((s) => [roleKey(s.role), s.role]));
  const workstreams = new Set(content.workstreams.map((w) => w.key));
  for (const n of out.add) {
    const exists = byKey();
    if (!KEY.test(n.key) || exists.has(n.key)) {
      ignore(`Addition "${n.name}" ignored: its key must be new.`);
      continue;
    }
    if (!workstreams.has(n.workstream)) {
      ignore(`Addition "${n.name}" ignored: no workstream "${n.workstream}".`);
      continue;
    }
    const name = n.name.trim().replace(/\s+/g, " ");
    if (EMAIL.test(name) || EMAIL.test(n.description) || EMAIL.test(n.deliverable)) {
      ignore(`Addition "${name}" ignored: it contains an e-mail address.`);
      continue;
    }
    const [o, m, p] = ordered(n.durationO, n.durationM, n.durationP);
    content.activities.push({
      key: n.key,
      workstreamKey: n.workstream,
      parentKey: null,
      name: name.slice(0, 200),
      description: n.description.trim().slice(0, 400),
      deliverable: n.deliverable.trim().slice(0, 200),
      processGroup: "EXECUTING",
      durationO: o,
      durationM: m,
      durationP: p,
      effortHours: null,
      ownerRole: roles.get(roleKey(n.ownerRole)) ?? "Project Manager",
      isMilestone: false,
      isGate: false,
      standardKey: null,
      dependencies: [...new Set(n.after)]
        .filter((k) => k !== n.key && content.activities.some((x) => x.key === k))
        .map((k) => ({ predecessorKey: k, type: "FS" as const, lagDays: 0 })),
      eventDay: null,
      finishBeforeEvent: false,
      heldToLastEventDay: false,
      approverRole: null,
    });
    counts.added++;
  }

  const summary = [
    counts.renamed && `${counts.renamed} renamed`,
    counts.retimed && `${counts.retimed} re-timed`,
    counts.removed && `${counts.removed} removed`,
    counts.added && `${counts.added} added`,
  ].filter(Boolean);
  const head = out.notes.trim();
  return {
    content: parseTemplateContent(content),
    notes: [
      ...(head ? [head] : []),
      ...(summary.length ? [`Changes: ${summary.join(", ")}.`] : ["No changes were needed."]),
      ...notes,
    ],
    counts,
  };
}

/** What the model is shown of a template: keys, names, lengths and flags. No ids, no people, no dates. */
export function tailorBrief(content: TemplateContent) {
  const ws = new Map(content.workstreams.map((w) => [w.key, w.name]));
  return {
    workstreams: content.workstreams.map((w) => ({ key: w.key, name: w.name })),
    activities: content.activities.map((a) => ({
      key: a.key,
      workstream: ws.get(a.workstreamKey) ?? a.workstreamKey,
      workstreamKey: a.workstreamKey,
      name: a.name,
      durationM: a.durationM,
      ownerRole: a.ownerRole,
      standard: !!a.standardKey,
      gate: a.isGate,
      eventDay: a.eventDay,
      fixed: a.heldToLastEventDay || a.finishBeforeEvent,
      after: a.dependencies.map((d) => d.predecessorKey),
    })),
    roles: content.stakeholders.map((s) => s.role),
  };
}
