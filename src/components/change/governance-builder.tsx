"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AddActivityOp, ChangeOp } from "@/lib/change/ops";
import type { ChangeControlView, ChangeFormStakeholder } from "@/lib/change/view-types";

const select = "border-input bg-background h-9 w-full rounded-md border px-2 text-sm";
const ROLES = [
  ["RESPONSIBLE", "Responsible"],
  ["ACCOUNTABLE", "Accountable"],
  ["ACCOUNTABLE_RESPONSIBLE", "Accountable and Responsible"],
  ["CONSULTED", "Consulted"],
  ["INFORMED", "Informed"],
] as const;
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
  const removed = new Set(
    ops.flatMap((o) => (o.op === "REMOVE_STAKEHOLDER" ? [o.stakeholderId] : []))
  );
  const newStakeholders = ops.flatMap((o) =>
    o.op === "ADD_STAKEHOLDER" ? [{ id: o.id, name: o.name }] : []
  );
  const stakeholders = [
    ...form.stakeholders.filter((s) => !removed.has(s.id)).map((s) => ({ id: s.id, name: s.name })),
    ...newStakeholders.map((s) => ({ id: s.id, name: `${s.name} (new)` })),
  ];
  const addedActs = ops.filter((o): o is AddActivityOp => o.op === "ADD_ACTIVITY");
  const raciTargets = [
    ...form.activities
      .filter((a) => a.isLeaf)
      .map((a) => ({ id: a.id, label: `${a.code} ${a.name}` })),
    ...addedActs.map((a) => ({ id: a.id, label: `${a.name} (new)` })),
  ];
  const gates = [
    ...form.activities
      .filter((a) => a.kind === "gate")
      .map((a) => ({ id: a.id, label: `${a.code} ${a.name}` })),
    ...addedActs.filter((a) => a.isGate).map((a) => ({ id: a.id, label: `${a.name} (new)` })),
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
  const [name, setName] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [power, setPower] = useState(3);
  const [interest, setInterest] = useState(3);
  const [attitude, setAttitude] = useState<ChangeFormStakeholder["attitude"]>("NEUTRAL");
  const [external, setExternal] = useState(false);
  const [user, setUser] = useState("");
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      <Field label="Name" wide>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="New stakeholder name"
        />
      </Field>
      <Field label="Role">
        <Input
          value={roleTitle}
          onChange={(e) => setRoleTitle(e.target.value)}
          aria-label="New stakeholder role"
        />
      </Field>
      <Field label="Power (1-5)">
        <Input
          type="number"
          min={1}
          max={5}
          value={power}
          onChange={(e) => setPower(Number(e.target.value))}
          aria-label="New stakeholder power"
        />
      </Field>
      <Field label="Interest (1-5)">
        <Input
          type="number"
          min={1}
          max={5}
          value={interest}
          onChange={(e) => setInterest(Number(e.target.value))}
          aria-label="New stakeholder interest"
        />
      </Field>
      <Field label="Attitude">
        <select
          className={select}
          value={attitude}
          onChange={(e) => setAttitude(e.target.value as typeof attitude)}
          aria-label="New stakeholder attitude"
        >
          <option value="SUPPORTER">Supporter</option>
          <option value="NEUTRAL">Neutral</option>
          <option value="RESISTANT">Resistant</option>
        </select>
      </Field>
      <Field label="Linked user (optional)">
        <select
          className={select}
          value={user}
          onChange={(e) => setUser(e.target.value)}
          aria-label="New stakeholder linked user"
        >
          <option value="">Nobody</option>
          {form.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={external} onChange={(e) => setExternal(e.target.checked)} />{" "}
        External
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
          Add to request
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
      <Field label="Stakeholder" wide>
        <select
          className={select}
          value={id}
          onChange={(e) => {
            setId(e.target.value);
            setDraft({});
          }}
          aria-label="Stakeholder to edit"
        >
          <option value="">Choose...</option>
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
          <Field label="Name">
            <Input
              value={value("name")}
              onChange={(e) => set("name", e.target.value)}
              aria-label="Edit stakeholder name"
            />
          </Field>
          <Field label="Role">
            <Input
              value={value("roleTitle")}
              onChange={(e) => set("roleTitle", e.target.value)}
              aria-label="Edit stakeholder role"
            />
          </Field>
          <Field label="Power (1-5)">
            <Input
              type="number"
              min={1}
              max={5}
              value={value("power")}
              onChange={(e) => set("power", Number(e.target.value))}
              aria-label="Edit stakeholder power"
            />
          </Field>
          <Field label="Interest (1-5)">
            <Input
              type="number"
              min={1}
              max={5}
              value={value("interest")}
              onChange={(e) => set("interest", Number(e.target.value))}
              aria-label="Edit stakeholder interest"
            />
          </Field>
          <Field label="Attitude">
            <select
              className={select}
              value={value("attitude")}
              onChange={(e) => set("attitude", e.target.value as ChangeFormStakeholder["attitude"])}
              aria-label="Edit stakeholder attitude"
            >
              <option value="SUPPORTER">Supporter</option>
              <option value="NEUTRAL">Neutral</option>
              <option value="RESISTANT">Resistant</option>
            </select>
          </Field>
          <Field label="Linked user">
            <select
              className={select}
              value={value("linkedUserId") ?? ""}
              onChange={(e) => set("linkedUserId", e.target.value || null)}
              aria-label="Edit stakeholder linked user"
            >
              <option value="">Nobody</option>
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
            External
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
          Add to request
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
        <Field label="Stakeholder to remove">
          <select
            className={select}
            value={id}
            onChange={(e) => setId(e.target.value)}
            aria-label="Stakeholder to remove"
          >
            <option value="">Choose...</option>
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
          Add to request
        </Button>
      </div>
      {id && (gatesOf(id).length > 0 || accountableOf(id) > 0) && (
        <p className="text-sm text-amber-900 dark:text-amber-100" data-testid="remove-warning">
          {gatesOf(id).length > 0 &&
            `They approve ${gatesOf(id).length} gate${gatesOf(id).length === 1 ? "" : "s"}: choose other approvers in this request. `}
          {accountableOf(id) > 0 &&
            `They are Accountable on ${accountableOf(id)} activit${accountableOf(id) === 1 ? "y" : "ies"}: make someone else Accountable in this request.`}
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
  const [act, setAct] = useState("");
  const [who, setWho] = useState("");
  const [role, setRole] = useState<(typeof ROLES)[number][0] | "NONE">("ACCOUNTABLE");
  const names = new Map(form.stakeholders.map((s) => [s.id, s.name]));
  const current = form.raci.filter((c) => c.activityId === act);
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-4">
        <Field label="Activity" wide>
          <select
            className={select}
            value={act}
            onChange={(e) => setAct(e.target.value)}
            aria-label="RACI activity"
          >
            <option value="">Choose...</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Person">
          <select
            className={select}
            value={who}
            onChange={(e) => setWho(e.target.value)}
            aria-label="RACI person"
          >
            <option value="">Choose...</option>
            {stakeholders.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Role">
          <select
            className={select}
            value={role}
            onChange={(e) => setRole(e.target.value as typeof role)}
            aria-label="RACI role"
          >
            {ROLES.map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
            <option value="NONE">No role</option>
          </select>
        </Field>
      </div>
      {current.length > 0 && (
        <p className="text-muted-foreground text-sm">
          Now:{" "}
          {current.map((c) => `${names.get(c.stakeholderId) ?? "?"} ${LETTER[c.role]}`).join(", ")}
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
        Add to request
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
  const [gate, setGate] = useState("");
  const [who, setWho] = useState("");
  const now = form.activities.find((a) => a.id === gate)?.approverStakeholderId;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Gate">
        <select
          className={select}
          value={gate}
          onChange={(e) => setGate(e.target.value)}
          aria-label="Gate"
        >
          <option value="">Choose...</option>
          {gates.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="New approver">
        <select
          className={select}
          value={who}
          onChange={(e) => setWho(e.target.value)}
          aria-label="New approver"
        >
          <option value="">Choose...</option>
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
        Add to request
      </Button>
      {now && (
        <p className="text-muted-foreground w-full text-sm">
          Now approved by {form.stakeholders.find((s) => s.id === now)?.name ?? "?"}.
        </p>
      )}
    </div>
  );
}
