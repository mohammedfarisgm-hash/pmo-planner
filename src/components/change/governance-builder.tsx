"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { enumLabel } from "@/i18n/enum-label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AddActivityOp, ChangeOp } from "@/lib/change/ops";
import type { ChangeControlView, ChangeFormStakeholder } from "@/lib/change/view-types";

const select = "border-input bg-background h-9 w-full rounded-md border px-2 text-sm";
const ROLES = [
  "RESPONSIBLE",
  "ACCOUNTABLE",
  "ACCOUNTABLE_RESPONSIBLE",
  "CONSULTED",
  "INFORMED",
] as const;
const ATTITUDES = ["SUPPORTER", "NEUTRAL", "RESISTANT"] as const;
const LETTER = {
  RESPONSIBLE: "R",
  ACCOUNTABLE: "A",
  ACCOUNTABLE_RESPONSIBLE: "A/R",
  CONSULTED: "C",
  INFORMED: "I",
} as const;
type Form = ChangeControlView["form"];
export type GovernanceKind = "st-add" | "st-edit" | "st-remove" | "raci" | "approver";

/**
 * The builders for the stakeholder, RACI and gate-approver changes of a request. They only produce
 * operations; the server checks and applies them. Stakeholders and activities the request adds are
 * offered next to the existing ones, and a stakeholder it removes is not.
 */
export function GovernanceBuilder({
  kind,
  form,
  ops,
  counter,
  onAdd,
}: {
  kind: GovernanceKind;
  form: Form;
  ops: ChangeOp[];
  counter: number;
  onAdd: (op: ChangeOp) => void;
}) {
  const tf = useTranslations("changes.form");
  const removed = new Set(
    ops.flatMap((o) => (o.op === "REMOVE_STAKEHOLDER" ? [o.stakeholderId] : []))
  );
  const newStakeholders = ops.flatMap((o) =>
    o.op === "ADD_STAKEHOLDER" ? [{ id: o.id, name: o.name }] : []
  );
  const stakeholders = [
    ...form.stakeholders.filter((s) => !removed.has(s.id)).map((s) => ({ id: s.id, name: s.name })),
    ...newStakeholders.map((s) => ({ id: s.id, name: tf("newTag", { name: s.name }) })),
  ];
  const addedActs = ops.filter((o): o is AddActivityOp => o.op === "ADD_ACTIVITY");
  const raciTargets = [
    ...form.activities
      .filter((a) => a.isLeaf)
      .map((a) => ({ id: a.id, label: `${a.code} ${a.name}` })),
    ...addedActs.map((a) => ({ id: a.id, label: tf("newTag", { name: a.name }) })),
  ];
  const gates = [
    ...form.activities
      .filter((a) => a.kind === "gate")
      .map((a) => ({ id: a.id, label: `${a.code} ${a.name}` })),
    ...addedActs
      .filter((a) => a.isGate)
      .map((a) => ({ id: a.id, label: tf("newTag", { name: a.name }) })),
  ];

  if (kind === "st-add") return <AddStakeholder form={form} counter={counter} onAdd={onAdd} />;
  if (kind === "st-edit") return <EditStakeholder form={form} removed={removed} onAdd={onAdd} />;
  if (kind === "st-remove")
    return <RemoveStakeholder form={form} removed={removed} onAdd={onAdd} />;
  if (kind === "raci")
    return (
      <ChangeRaci form={form} targets={raciTargets} stakeholders={stakeholders} onAdd={onAdd} />
    );
  return <GateApprover form={form} gates={gates} stakeholders={stakeholders} onAdd={onAdd} />;
}

function Field({
  label,
  children,
  wide,
}: {
  label: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={`space-y-1 text-sm ${wide ? "sm:col-span-2" : ""}`}>
      <span className="block font-medium">{label}</span>
      {children}
    </label>
  );
}

function AddStakeholder({
  form,
  counter,
  onAdd,
}: {
  form: Form;
  counter: number;
  onAdd: (op: ChangeOp) => void;
}) {
  const t = useTranslations("changes.gov");
  const tf = useTranslations("changes.form");
  const te = useTranslations("enums");
  const [name, setName] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [power, setPower] = useState(3);
  const [interest, setInterest] = useState(3);
  const [attitude, setAttitude] = useState<ChangeFormStakeholder["attitude"]>("NEUTRAL");
  const [external, setExternal] = useState(false);
  const [user, setUser] = useState("");
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      <Field label={t("name")} wide>
        <Input value={name} onChange={(e) => setName(e.target.value)} aria-label={t("newName")} />
      </Field>
      <Field label={t("role")}>
        <Input
          value={roleTitle}
          onChange={(e) => setRoleTitle(e.target.value)}
          aria-label={t("newRole")}
        />
      </Field>
      <Field label={t("power")}>
        <Input
          type="number"
          min={1}
          max={5}
          value={power}
          onChange={(e) => setPower(Number(e.target.value))}
          aria-label={t("newPower")}
        />
      </Field>
      <Field label={t("interest")}>
        <Input
          type="number"
          min={1}
          max={5}
          value={interest}
          onChange={(e) => setInterest(Number(e.target.value))}
          aria-label={t("newInterest")}
        />
      </Field>
      <Field label={t("attitude")}>
        <select
          className={select}
          value={attitude}
          onChange={(e) => setAttitude(e.target.value as typeof attitude)}
          aria-label={t("newAttitude")}
        >
          {ATTITUDES.map((a) => (
            <option key={a} value={a}>
              {enumLabel(te, "attitude", a)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("linkedUserOptional")}>
        <select
          className={select}
          value={user}
          onChange={(e) => setUser(e.target.value)}
          aria-label={t("newLinkedUser")}
        >
          <option value="">{t("nobody")}</option>
          {form.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={external} onChange={(e) => setExternal(e.target.checked)} />{" "}
        {t("external")}
      </label>
      <div className="flex items-end">
        <Button
          type="button"
          disabled={!name.trim()}
          onClick={() => {
            onAdd({
              op: "ADD_STAKEHOLDER",
              id: `new-s${counter}`,
              name: name.trim(),
              roleTitle: roleTitle.trim(),
              isExternal: external,
              power,
              interest,
              attitude,
              concerns: "",
              engagementStrategy: "",
              linkedUserId: user || null,
              contactEmail: null,
            });
            setName("");
            setRoleTitle("");
          }}
        >
          {tf("addToRequest")}
        </Button>
      </div>
    </div>
  );
}

function EditStakeholder({
  form,
  removed,
  onAdd,
}: {
  form: Form;
  removed: Set<string>;
  onAdd: (op: ChangeOp) => void;
}) {
  const t = useTranslations("changes.gov");
  const tf = useTranslations("changes.form");
  const te = useTranslations("enums");
  const [id, setId] = useState("");
  const cur = form.stakeholders.find((s) => s.id === id);
  const [draft, setDraft] = useState<Partial<ChangeFormStakeholder>>({});
  const value = <K extends keyof ChangeFormStakeholder>(k: K) =>
    (k in draft ? draft[k] : cur?.[k]) as ChangeFormStakeholder[K];
  const set = <K extends keyof ChangeFormStakeholder>(k: K, v: ChangeFormStakeholder[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));
  const changes = Object.fromEntries(
    Object.entries(draft).filter(([k, v]) => cur && cur[k as keyof ChangeFormStakeholder] !== v)
  );
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      <Field label={t("stakeholder")} wide>
        <select
          className={select}
          value={id}
          onChange={(e) => {
            setId(e.target.value);
            setDraft({});
          }}
          aria-label={t("toEdit")}
        >
          <option value="">{tf("choose")}</option>
          {form.stakeholders
            .filter((s) => !removed.has(s.id))
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
      </Field>
      {cur && (
        <>
          <Field label={t("name")}>
            <Input
              value={value("name")}
              onChange={(e) => set("name", e.target.value)}
              aria-label={t("editName")}
            />
          </Field>
          <Field label={t("role")}>
            <Input
              value={value("roleTitle")}
              onChange={(e) => set("roleTitle", e.target.value)}
              aria-label={t("editRole")}
            />
          </Field>
          <Field label={t("power")}>
            <Input
              type="number"
              min={1}
              max={5}
              value={value("power")}
              onChange={(e) => set("power", Number(e.target.value))}
              aria-label={t("editPower")}
            />
          </Field>
          <Field label={t("interest")}>
            <Input
              type="number"
              min={1}
              max={5}
              value={value("interest")}
              onChange={(e) => set("interest", Number(e.target.value))}
              aria-label={t("editInterest")}
            />
          </Field>
          <Field label={t("attitude")}>
            <select
              className={select}
              value={value("attitude")}
              onChange={(e) => set("attitude", e.target.value as ChangeFormStakeholder["attitude"])}
              aria-label={t("editAttitude")}
            >
              {ATTITUDES.map((a) => (
                <option key={a} value={a}>
                  {enumLabel(te, "attitude", a)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("linkedUser")}>
            <select
              className={select}
              value={value("linkedUserId") ?? ""}
              onChange={(e) => set("linkedUserId", e.target.value || null)}
              aria-label={t("editLinkedUser")}
            >
              <option value="">{t("nobody")}</option>
              {form.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={value("isExternal")}
              onChange={(e) => set("isExternal", e.target.checked)}
            />{" "}
            {t("external")}
          </label>
        </>
      )}
      <div className="flex items-end">
        <Button
          type="button"
          disabled={!cur || Object.keys(changes).length === 0}
          onClick={() => {
            onAdd({ op: "UPDATE_STAKEHOLDER", stakeholderId: id, changes } as ChangeOp);
            setId("");
            setDraft({});
          }}
        >
          {tf("addToRequest")}
        </Button>
      </div>
    </div>
  );
}

function RemoveStakeholder({
  form,
  removed,
  onAdd,
}: {
  form: Form;
  removed: Set<string>;
  onAdd: (op: ChangeOp) => void;
}) {
  const t = useTranslations("changes.gov");
  const tf = useTranslations("changes.form");
  const [id, setId] = useState("");
  const gatesOf = (sid: string) => form.activities.filter((a) => a.approverStakeholderId === sid);
  const accountableOf = (sid: string) =>
    form.raci.filter(
      (c) =>
        c.stakeholderId === sid &&
        (c.role === "ACCOUNTABLE" || c.role === "ACCOUNTABLE_RESPONSIBLE")
    ).length;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("toRemove")}>
          <select
            className={select}
            value={id}
            onChange={(e) => setId(e.target.value)}
            aria-label={t("toRemove")}
          >
            <option value="">{tf("choose")}</option>
            {form.stakeholders
              .filter((s) => !removed.has(s.id))
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </Field>
        <Button
          type="button"
          disabled={!id}
          onClick={() => {
            onAdd({ op: "REMOVE_STAKEHOLDER", stakeholderId: id });
            setId("");
          }}
        >
          {tf("addToRequest")}
        </Button>
      </div>
      {id && (gatesOf(id).length > 0 || accountableOf(id) > 0) && (
        <p className="text-sm text-amber-900 dark:text-amber-100" data-testid="remove-warning">
          {gatesOf(id).length > 0 && t("approvesGates", { n: gatesOf(id).length }) + " "}
          {accountableOf(id) > 0 && t("isAccountable", { n: accountableOf(id) })}
        </p>
      )}
    </div>
  );
}

function ChangeRaci({
  form,
  targets,
  stakeholders,
  onAdd,
}: {
  form: Form;
  targets: { id: string; label: string }[];
  stakeholders: { id: string; name: string }[];
  onAdd: (op: ChangeOp) => void;
}) {
  const t = useTranslations("changes.gov");
  const tf = useTranslations("changes.form");
  const te = useTranslations("enums");
  const tc = useTranslations("wizard.common");
  const [act, setAct] = useState("");
  const [who, setWho] = useState("");
  const [role, setRole] = useState<(typeof ROLES)[number] | "NONE">("ACCOUNTABLE");
  const names = new Map(form.stakeholders.map((s) => [s.id, s.name]));
  const current = form.raci.filter((c) => c.activityId === act);
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-4">
        <Field label={t("activity")} wide>
          <select
            className={select}
            value={act}
            onChange={(e) => setAct(e.target.value)}
            aria-label={t("raciActivity")}
          >
            <option value="">{tf("choose")}</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("person")}>
          <select
            className={select}
            value={who}
            onChange={(e) => setWho(e.target.value)}
            aria-label={t("raciPerson")}
          >
            <option value="">{tf("choose")}</option>
            {stakeholders.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("role")}>
          <select
            className={select}
            value={role}
            onChange={(e) => setRole(e.target.value as typeof role)}
            aria-label={t("raciRole")}
          >
            {ROLES.map((v) => (
              <option key={v} value={v}>
                {enumLabel(te, "raciRole", v)}
              </option>
            ))}
            <option value="NONE">{t("noRole")}</option>
          </select>
        </Field>
      </div>
      {current.length > 0 && (
        <p className="text-muted-foreground text-sm">
          {t("now", {
            list: current
              .map((c) => `${names.get(c.stakeholderId) ?? "?"} ${LETTER[c.role]}`)
              .join(tc("listSeparator")),
          })}
        </p>
      )}
      <Button
        type="button"
        disabled={!act || !who}
        onClick={() => {
          onAdd({
            op: "SET_RACI",
            activityId: act,
            stakeholderId: who,
            role: role === "NONE" ? null : role,
          });
          setWho("");
        }}
      >
        {tf("addToRequest")}
      </Button>
    </div>
  );
}

function GateApprover({
  form,
  gates,
  stakeholders,
  onAdd,
}: {
  form: Form;
  gates: { id: string; label: string }[];
  stakeholders: { id: string; name: string }[];
  onAdd: (op: ChangeOp) => void;
}) {
  const t = useTranslations("changes.gov");
  const tf = useTranslations("changes.form");
  const [gate, setGate] = useState("");
  const [who, setWho] = useState("");
  const now = form.activities.find((a) => a.id === gate)?.approverStakeholderId;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label={t("gate")}>
        <select
          className={select}
          value={gate}
          onChange={(e) => setGate(e.target.value)}
          aria-label={t("gate")}
        >
          <option value="">{tf("choose")}</option>
          {gates.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("newApprover")}>
        <select
          className={select}
          value={who}
          onChange={(e) => setWho(e.target.value)}
          aria-label={t("newApprover")}
        >
          <option value="">{tf("choose")}</option>
          {stakeholders.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </Field>
      <Button
        type="button"
        disabled={!gate || !who}
        onClick={() => {
          onAdd({ op: "SET_GATE_APPROVER", activityId: gate, stakeholderId: who });
          setWho("");
        }}
      >
        {tf("addToRequest")}
      </Button>
      {now && (
        <p className="text-muted-foreground w-full text-sm">
          {t("nowApprovedBy", { name: form.stakeholders.find((s) => s.id === now)?.name ?? "?" })}
        </p>
      )}
    </div>
  );
}
