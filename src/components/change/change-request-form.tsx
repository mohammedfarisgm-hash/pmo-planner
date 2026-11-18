"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { enumLabel } from "@/i18n/enum-label";
import { localeOfTag } from "@/i18n/config";
import { previewChangeAction, raiseChangeAction } from "@/app/(app)/projects/change-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MIN_REASON_LENGTH } from "@/lib/baseline/readiness";
import type { ChangeImpact } from "@/lib/change/impact";
import type { AddActivityOp, ChangeOp } from "@/lib/change/ops";
import type { ChangeFormActivity, ChangeControlView } from "@/lib/change/view-types";
import { ImpactView } from "./impact-view";
import { GovernanceBuilder, type GovernanceKind } from "./governance-builder";

const select = "border-input bg-background h-9 w-full rounded-md border px-2 text-sm";
type Kind = "task" | "milestone" | "gate";
type Builder = "add" | "remove" | "link" | "unlink" | "event" | GovernanceKind;

interface Choice {
  id: string;
  label: string;
}

/**
 * The form for raising a change request: build a list of changes (add an activity, remove one, add or
 * change a link, remove a link), see the impact, then raise it. The server recomputes the impact when the
 * request is raised; nothing here is trusted.
 */
export function ChangeRequestForm({
  view,
}: {
  view: ChangeControlView["form"] & { projectId: string };
}) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const [ops, setOps] = useState<ChangeOp[]>([]);
  const [builder, setBuilder] = useState<Builder>("add");
  const t = useTranslations("changes.form");
  const te = useTranslations("enums");
  const tc = useTranslations("wizard.common");
  // English keeps the role word it always showed here (the enum value in lower case); another language uses its own word.
  const english = localeOfTag(useLocale()) === "en";
  const eventLabel = view.event
    ? view.event.label === "event"
      ? t("eventLabel")
      : t("deadlineLabel")
    : t("eventLabel");
  const [counter, setCounter] = useState(1);
  const [impact, setImpact] = useState<ChangeImpact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add-activity fields
  const [name, setName] = useState("");
  const [workstreamId, setWorkstreamId] = useState(view.workstreams[0]?.id ?? "");
  const [parentId, setParentId] = useState("");
  const [duration, setDuration] = useState(3);
  const [kind, setKind] = useState<Kind>("task");
  const [ownerRole, setOwnerRole] = useState("");
  const [approver, setApprover] = useState("");
  const [predId, setPredId] = useState("");
  // Link fields
  const [succ, setSucc] = useState("");
  const [pred, setPred] = useState("");
  const [linkType, setLinkType] = useState<"FS" | "SS" | "FF" | "SF">("FS");
  const [lag, setLag] = useState(0);
  const [eventStart, setEventStart] = useState(view.event?.start ?? "");
  const [eventFinish, setEventFinish] = useState(view.event?.finish ?? "");
  const [removeId, setRemoveId] = useState("");
  const [unlink, setUnlink] = useState("");

  const added = ops.filter((o): o is AddActivityOp => o.op === "ADD_ACTIVITY");
  const byId = useMemo(() => new Map(view.activities.map((a) => [a.id, a])), [view.activities]);
  const label = (a: ChangeFormActivity) => `${a.code} ${a.name}`;
  /** Activities a link can use: real work (not group rows), plus what this request has added so far. */
  const linkable: Choice[] = [
    ...view.activities.filter((a) => a.isLeaf).map((a) => ({ id: a.id, label: label(a) })),
    ...added.map((a) => ({ id: a.id, label: t("newTag", { name: a.name }) })),
  ];
  const parents = view.activities.filter(
    (a) => a.workstreamId === workstreamId && a.canHaveChildren && !a.isLeaf
  );
  const links = view.activities.flatMap((a) =>
    a.dependsOn.map((d) => ({
      key: `${a.id}|${d.predecessorId}`,
      successorId: a.id,
      predecessorId: d.predecessorId,
      text: t("linkText", {
        succ: label(a),
        pred: byId.get(d.predecessorId) ? label(byId.get(d.predecessorId)!) : "?",
      }),
    }))
  );
  const nameOf = (id: string) =>
    byId.get(id)?.name ?? added.find((a) => a.id === id)?.name ?? t("anActivity");

  const stName = (id: string) =>
    view.stakeholders.find((x) => x.id === id)?.name ??
    (() => {
      const added = ops.find((o) => o.op === "ADD_STAKEHOLDER" && o.id === id);
      return added && added.op === "ADD_STAKEHOLDER" ? added.name : undefined;
    })() ??
    t("aStakeholder");
  const describe = (o: ChangeOp) => {
    switch (o.op) {
      case "ADD_ACTIVITY":
        return (
          (o.isGate
            ? t("opAddGate", { name: o.name })
            : o.isMilestone
              ? t("opAddMilestone", { name: o.name })
              : t("opAddTask", { name: o.name, n: o.duration })) +
          (o.dependencies.length
            ? tc("listSeparator") + t("opAfter", { name: nameOf(o.dependencies[0].predecessorId) })
            : "")
        );
      case "REMOVE_ACTIVITY":
        return t("opRemove", { name: nameOf(o.activityId) });
      case "SET_DEPENDENCY":
        return o.lagDays
          ? t("opLinkLag", {
              succ: nameOf(o.successorId),
              pred: nameOf(o.predecessorId),
              type: o.type,
              lag: `${o.lagDays > 0 ? "+" : ""}${o.lagDays}`,
            })
          : t("opLink", {
              succ: nameOf(o.successorId),
              pred: nameOf(o.predecessorId),
              type: o.type,
            });
      case "REMOVE_DEPENDENCY":
        return t("opUnlink", { succ: nameOf(o.successorId), pred: nameOf(o.predecessorId) });
      case "ADD_STAKEHOLDER":
        return t("opAddStakeholder", { name: o.name });
      case "UPDATE_STAKEHOLDER":
        return t("opEditStakeholder", {
          name: stName(o.stakeholderId),
          fields: Object.keys(o.changes).join(", "),
        });
      case "REMOVE_STAKEHOLDER":
        return t("opRemoveStakeholder", { name: stName(o.stakeholderId) });
      case "SET_RACI":
        return o.role
          ? t("opRaciSet", {
              who: stName(o.stakeholderId),
              role: english ? o.role.toLowerCase() : enumLabel(te, "raciRole", o.role),
              activity: nameOf(o.activityId),
            })
          : t("opRaciClear", { who: stName(o.stakeholderId), activity: nameOf(o.activityId) });
      case "SET_GATE_APPROVER":
        return t("opApprover", {
          activity: nameOf(o.activityId),
          who: stName(o.stakeholderId),
        });
      case "SET_EVENT_DATES":
        return o.eventFinishDate !== o.eventStartDate
          ? t("opEventRange", {
              label: eventLabel,
              start: o.eventStartDate,
              finish: o.eventFinishDate,
            })
          : t("opEvent", { label: eventLabel, start: o.eventStartDate });
    }
  };

  const push = (o: ChangeOp) => {
    setOps((x) => [...x, o]);
    setImpact(null);
    setError(null);
    setCounter((n) => n + 1);
  };

  const addActivity = () => {
    if (!name.trim()) return setError(t("nameIt"));
    const milestone = kind !== "task";
    push({
      op: "ADD_ACTIVITY",
      id: `new-${counter}`,
      workstreamId,
      parentId: parentId || null,
      name: name.trim(),
      description: "",
      deliverable: "",
      processGroup: "EXECUTING",
      duration: milestone ? 0 : duration,
      isMilestone: milestone,
      isGate: kind === "gate",
      ownerRole: ownerRole.trim(),
      approverStakeholderId: kind === "gate" && approver ? approver : null,
      dependencies: predId ? [{ predecessorId: predId, type: "FS", lagDays: 0 }] : [],
    });
    setName("");
    setPredId("");
    setOwnerRole("");
  };

  const dropOp = (i: number) => {
    // Removing an added activity also removes every change after it that mentions it.
    const gone = ops[i];
    setOps((x) =>
      x.filter((o, j) => {
        if (j === i) return false;
        if (gone.op !== "ADD_ACTIVITY") return true;
        const mentions = JSON.stringify(o).includes(`"${gone.id}"`);
        return !mentions;
      })
    );
    setImpact(null);
  };

  const preview = async () => {
    setBusy(true);
    setError(null);
    const r = await previewChangeAction(view.projectId, ops);
    setBusy(false);
    if (!r.ok || !r.data) {
      setImpact(null);
      setError(r.error ?? t("couldNotImpact"));
    } else setImpact(r.data);
  };

  const raise = async () => {
    setBusy(true);
    setError(null);
    const r = await raiseChangeAction(view.projectId, { title, reason, operations: ops });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? t("couldNotRaise"));
    setTitle("");
    setReason("");
    setOps([]);
    setImpact(null);
    router.refresh();
  };

  const ready =
    title.trim().length >= 3 && reason.trim().length >= MIN_REASON_LENGTH && ops.length > 0;

  return (
    <section
      aria-labelledby="raise-h"
      className="space-y-4 rounded-md border p-4"
      data-testid="change-form"
    >
      <h2 id="raise-h" className="text-lg font-semibold">
        {t("title")}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t("requestTitle")}</span>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label={t("requestTitleLabel")}
          />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="block font-medium">{t("why")}</span>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            aria-label={t("whyLabel")}
          />
        </label>
      </div>

      <fieldset className="space-y-3 rounded border p-3">
        <legend className="px-1 text-sm font-medium">{t("theChanges")}</legend>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("kindLabel")}>
          {(
            [
              ["add", t("tabs.add")],
              ["remove", t("tabs.remove")],
              ["link", t("tabs.link")],
              ["unlink", t("tabs.unlink")],
              ["st-add", t("tabs.st-add")],
              ["st-edit", t("tabs.st-edit")],
              ["st-remove", t("tabs.st-remove")],
              ["raci", t("tabs.raci")],
              ["approver", t("tabs.approver")],
              ...(view.event ? ([["event", t("tabEvent", { label: eventLabel })]] as const) : []),
            ] as const
          ).map(([k, text]) => (
            <Button
              key={k}
              type="button"
              size="sm"
              role="tab"
              aria-selected={builder === k}
              variant={builder === k ? "default" : "outline"}
              onClick={() => setBuilder(k)}
            >
              {text}
            </Button>
          ))}
        </div>

        {builder === "add" && (
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="space-y-1 text-sm sm:col-span-2">
              <span className="block font-medium">{t("name")}</span>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label={t("nameLabel")}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{t("type")}</span>
              <select
                className={select}
                value={kind}
                onChange={(e) => setKind(e.target.value as Kind)}
                aria-label={t("typeLabel")}
              >
                <option value="task">{t("typeTask")}</option>
                <option value="milestone">{t("typeMilestone")}</option>
                <option value="gate">{t("typeGate")}</option>
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{t("workstream")}</span>
              <select
                className={select}
                value={workstreamId}
                onChange={(e) => {
                  setWorkstreamId(e.target.value);
                  setParentId("");
                }}
                aria-label={t("workstreamLabel")}
              >
                {view.workstreams.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{t("inside")}</span>
              <select
                className={select}
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                aria-label={t("insideLabel")}
              >
                <option value="">{t("topLevel")}</option>
                {parents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {label(p)}
                  </option>
                ))}
              </select>
            </label>
            {kind === "task" && (
              <label className="space-y-1 text-sm">
                <span className="block font-medium">{t("workingDays")}</span>
                <Input
                  type="number"
                  min={1}
                  max={2000}
                  value={duration}
                  onChange={(e) => setDuration(Number(e.target.value))}
                  aria-label={t("workingDaysLabel")}
                />
              </label>
            )}
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{t("ownerRole")}</span>
              <Input
                value={ownerRole}
                onChange={(e) => setOwnerRole(e.target.value)}
                aria-label={t("ownerRoleLabel")}
              />
            </label>
            {kind === "gate" && (
              <label className="space-y-1 text-sm">
                <span className="block font-medium">{t("approver")}</span>
                <select
                  className={select}
                  value={approver}
                  onChange={(e) => setApprover(e.target.value)}
                  aria-label={t("approverLabel")}
                >
                  <option value="">{t("suggestOne")}</option>
                  {view.stakeholders.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{t("startsAfter")}</span>
              <select
                className={select}
                value={predId}
                onChange={(e) => setPredId(e.target.value)}
                aria-label={t("startsAfterLabel")}
              >
                <option value="">{t("nothing")}</option>
                {linkable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end">
              <Button type="button" onClick={addActivity}>
                {t("addToRequest")}
              </Button>
            </div>
          </div>
        )}

        {builder === "remove" && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-64 flex-1 space-y-1 text-sm">
              <span className="block font-medium">{t("toRemove")}</span>
              <select
                className={select}
                value={removeId}
                onChange={(e) => setRemoveId(e.target.value)}
                aria-label={t("toRemove")}
              >
                <option value="">{t("choose")}</option>
                {view.activities.map((a) => (
                  <option key={a.id} value={a.id} disabled={!!a.removeBlockedReason}>
                    {label(a)}
                    {a.removeBlockedReason ? ` (cannot: ${a.removeBlockedReason})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              disabled={!removeId}
              onClick={() => {
                push({ op: "REMOVE_ACTIVITY", activityId: removeId });
                setRemoveId("");
              }}
            >
              {t("addToRequest")}
            </Button>
          </div>
        )}

        {builder === "link" && (
          <div className="grid gap-2 sm:grid-cols-4">
            <label className="space-y-1 text-sm sm:col-span-2">
              <span className="block font-medium">{t("thisActivity")}</span>
              <select
                className={select}
                value={succ}
                onChange={(e) => setSucc(e.target.value)}
                aria-label={t("thisActivityLabel")}
              >
                <option value="">{t("choose")}</option>
                {linkable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              <span className="block font-medium">{t("waitsFor")}</span>
              <select
                className={select}
                value={pred}
                onChange={(e) => setPred(e.target.value)}
                aria-label={t("waitsForLabel")}
              >
                <option value="">{t("choose")}</option>
                {linkable
                  .filter((c) => c.id !== succ)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{t("linkType")}</span>
              <select
                className={select}
                value={linkType}
                onChange={(e) => setLinkType(e.target.value as typeof linkType)}
                aria-label={t("linkType")}
              >
                {(["FS", "SS", "FF", "SF"] as const).map((type) => (
                  <option key={type} value={type}>
                    {enumLabel(te, "dependencyType", type)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{t("lag")}</span>
              <Input
                type="number"
                value={lag}
                onChange={(e) => setLag(Math.trunc(Number(e.target.value)))}
                aria-label={t("lagLabel")}
              />
            </label>
            <div className="flex items-end">
              <Button
                type="button"
                disabled={!succ || !pred}
                onClick={() => {
                  push({
                    op: "SET_DEPENDENCY",
                    successorId: succ,
                    predecessorId: pred,
                    type: linkType,
                    lagDays: lag,
                  });
                  setSucc("");
                  setPred("");
                }}
              >
                {t("addToRequest")}
              </Button>
            </div>
          </div>
        )}

        {(builder === "st-add" ||
          builder === "st-edit" ||
          builder === "st-remove" ||
          builder === "raci" ||
          builder === "approver") && (
          <GovernanceBuilder kind={builder} form={view} ops={ops} counter={counter} onAdd={push} />
        )}

        {builder === "event" && view.event && (
          <div className="flex flex-wrap items-end gap-2" data-testid="event-builder">
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{t("newStart")}</span>
              <Input
                type="date"
                value={eventStart}
                onChange={(e) => setEventStart(e.target.value)}
                aria-label={t("newStartLabel")}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">{t("newFinish")}</span>
              <Input
                type="date"
                value={eventFinish}
                onChange={(e) => setEventFinish(e.target.value)}
                aria-label={t("newFinishLabel")}
              />
            </label>
            <Button
              type="button"
              disabled={!eventStart || !eventFinish || eventFinish < eventStart}
              onClick={() => {
                // One move per request: a new one replaces the old.
                setOps((x) => x.filter((o) => o.op !== "SET_EVENT_DATES"));
                push({
                  op: "SET_EVENT_DATES",
                  eventStartDate: eventStart,
                  eventFinishDate: eventFinish,
                });
              }}
            >
              {t("addToTheRequest")}
            </Button>
            <p className="text-muted-foreground w-full text-xs">
              {view.event.finish !== view.event.start
                ? t("currentlyRange", { start: view.event.start, finish: view.event.finish })
                : t("currentlyOne", { start: view.event.start })}
            </p>
          </div>
        )}

        {builder === "unlink" && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-64 flex-1 space-y-1 text-sm">
              <span className="block font-medium">{t("linkToRemove")}</span>
              <select
                className={select}
                value={unlink}
                onChange={(e) => setUnlink(e.target.value)}
                aria-label={t("linkToRemove")}
              >
                <option value="">{t("choose")}</option>
                {links.map((l) => (
                  <option key={l.key} value={l.key}>
                    {l.text}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              disabled={!unlink}
              onClick={() => {
                const [s, p] = unlink.split("|");
                push({ op: "REMOVE_DEPENDENCY", successorId: s, predecessorId: p });
                setUnlink("");
              }}
            >
              {t("addToRequest")}
            </Button>
          </div>
        )}

        {ops.length > 0 && (
          <ol className="space-y-1 text-sm" aria-label={t("opsLabel")} data-testid="change-ops">
            {ops.map((o, i) => (
              <li key={i} className="flex items-center justify-between gap-2 rounded border p-2">
                <span>
                  {i + 1}. {describe(o)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => dropOp(i)}
                  aria-label={t("removeChange", { n: i + 1 })}
                >
                  {t("remove")}
                </Button>
              </li>
            ))}
          </ol>
        )}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy || ops.length === 0}
          onClick={preview}
        >
          {t("showImpact")}
        </Button>
        <Button type="button" disabled={busy || !ready} onClick={raise}>
          {t("raise")}
        </Button>
      </div>
      {error && (
        <p
          role="alert"
          className="text-sm text-red-700 dark:text-red-300"
          data-testid="change-form-error"
        >
          {error}
        </p>
      )}
      {impact && (
        <div className="space-y-2" data-testid="change-preview">
          <h3 className="font-medium">{t("impactNow")}</h3>
          <ImpactView impact={impact} />
        </div>
      )}
    </section>
  );
}
