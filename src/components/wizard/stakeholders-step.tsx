"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  addMissingOwnerRolesAction,
  goToStepAction,
  saveStakeholdersAction,
} from "@/app/(app)/projects/wizard-actions";
import { PowerInterestGrid } from "@/components/stakeholders/power-interest-grid";
import {
  ATTITUDES,
  ATTITUDE_LABELS,
  QUADRANTS,
  QUADRANT_LABELS,
  newStakeholderId,
  placeInQuadrant,
  quadrantFor,
  type Quadrant,
  type StakeholderRow,
} from "@/lib/stakeholders/model";
import { useAutosave, useGenerate } from "./use-generate";
import { GenerationProgress, NoticeBanner } from "./generation-ui";
import { WizardShell } from "./wizard-shell";

export interface LinkableUser {
  id: string;
  name: string;
  email: string;
}

const SCORES = [1, 2, 3, 4, 5];

export function StakeholdersStep({
  projectId,
  initial,
  users,
  threshold,
  missingOwnerRoles,
  reached,
  canEdit,
}: {
  projectId: string;
  initial: StakeholderRow[];
  users: LinkableUser[];
  threshold: number;
  /** Owner roles the plan uses that are not in the register. */
  missingOwnerRoles: string[];

  reached: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<StakeholderRow[]>(initial);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const gen = useGenerate();
  const started = useRef(false);
  const latest = useRef(rows);
  useEffect(() => {
    latest.current = rows;
  });

  // The quadrant is always derived from the scores and the org threshold, never typed in.
  const derive = (r: StakeholderRow): StakeholderRow => ({
    ...r,
    quadrant: quadrantFor(r.power, r.interest, threshold),
  });

  const autosave = useAutosave(async () => {
    const sent = latest.current;
    const r = await saveStakeholdersAction(
      projectId,
      sent.map((s) => {
        // `quadrant` is not part of what the server accepts.
        const { quadrant, ...rest } = s;
        void quadrant;
        return rest;
      })
    );
    if (!r.ok || !r.data) throw new Error(r.error ?? "Could not save");
    // Swap the temporary ids of rows that were just created for their real ones.
    const sentIds = new Set(sent.filter((s) => !s.id.startsWith("new-")).map((s) => s.id));
    const created = r.data.rows.filter((s) => !sentIds.has(s.id));
    const fresh = sent.filter((s) => s.id.startsWith("new-"));
    const swap = new Map(fresh.map((s, i) => [s.id, created[i]?.id]));
    if (swap.size) {
      setRows((cur) => cur.map((s) => (swap.get(s.id) ? { ...s, id: swap.get(s.id)! } : s)));
      // Keep an open details panel open: its row just got a new id.
      setOpen((o) => (o && swap.get(o) ? swap.get(o)! : o));
    }
  });

  const addOwnerRoles = async () => {
    setError(null);
    setInfo(null);
    try {
      if (latest.current.length) await autosave.flush();
      const r = await addMissingOwnerRolesAction(projectId);
      if (!r.ok || !r.data) throw new Error(r.error ?? "Could not add the roles");
      setInfo(
        r.data.added.length === 0
          ? "Every owner role is already in the register."
          : `Added ${r.data.added.length} owner role${r.data.added.length === 1 ? "" : "s"}: ${r.data.added.join(", ")}.`
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add the roles");
    }
  };

  const suggest = async () => {
    setError(null);
    setInfo(null);
    try {
      // Anything the user just typed must be on the server before it merges new suggestions.
      if (latest.current.length) await autosave.flush();
      const done = await gen.run({ task: "stakeholders", projectId });
      setNotice(done.notice);
      setInfo(
        done.added === 0
          ? "No new stakeholders to add: every suggested role is already in your register."
          : `Added ${done.added} suggested stakeholder${done.added === 1 ? "" : "s"}.`
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not suggest stakeholders");
    }
  };

  // First visit with an empty register: suggest automatically.
  useEffect(() => {
    if (!started.current && canEdit && initial.length === 0) {
      started.current = true;
      void suggest();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (id: string, patch: Partial<StakeholderRow>) => {
    setRows((rs) => rs.map((r) => (r.id === id ? derive({ ...r, ...patch }) : r)));
    autosave.schedule();
  };
  const add = () => {
    const id = newStakeholderId();
    setRows((rs) => [
      ...rs,
      derive({
        id,
        name: "",
        roleTitle: "",
        isExternal: false,
        power: 3,
        interest: 3,
        attitude: "NEUTRAL",
        concerns: "",
        engagementStrategy: "",
        linkedUserId: null,
        contactEmail: null,
        quadrant: "MONITOR",
      }),
    ]);
    setOpen(id);
    autosave.schedule();
  };
  const remove = (id: string) => {
    setRows((rs) => rs.filter((r) => r.id !== id));
    autosave.schedule();
  };
  const moveTo = (id: string, quadrant: Quadrant) => {
    const r = rows.find((x) => x.id === id);
    if (r) update(id, placeInQuadrant(r, quadrant, threshold));
  };

  const next = () =>
    startTransition(async () => {
      setError(null);
      try {
        if (canEdit) await autosave.flush();
      } catch {
        return setError("Fix the problems above before continuing.");
      }
      const s = await goToStepAction(projectId, 5);
      if (!s.ok) return setError(s.error ?? "Could not continue");
      router.push(`/projects/${projectId}/wizard/5`);
    });

  const status =
    autosave.status === "saving"
      ? "Saving..."
      : autosave.status === "saved"
        ? "Draft saved"
        : autosave.status === "error"
          ? `Not saved: ${autosave.error}`
          : "";

  const counts = QUADRANTS.map((q) => [q, rows.filter((r) => r.quadrant === q).length] as const);

  return (
    <WizardShell projectId={projectId} step={4} reached={reached} saveSlot={status}>
      <div className="space-y-6">
        <p className="text-muted-foreground max-w-3xl text-sm">
          Suggested from your organization&apos;s stakeholder library first, then common
          private-sector stakeholders for this kind of project. Edit anything: accept, change,
          remove or add. The quadrant always follows from power and interest.
        </p>
        <NoticeBanner message={notice} />
        {canEdit && missingOwnerRoles.length > 0 && rows.length > 0 && (
          <section
            aria-label="Missing owner roles"
            data-testid="missing-owner-roles"
            className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"
          >
            <p>
              The plan gives work to roles that are not in your register:{" "}
              <strong>{missingOwnerRoles.join(", ")}</strong>. Until they are, the Project Manager
              is Responsible for their activities in the RACI matrix.
            </p>
            <Button
              type="button"
              size="sm"
              disabled={gen.busy}
              onClick={() => void addOwnerRoles()}
            >
              Add missing owner roles as stakeholders
            </Button>
          </section>
        )}
        {info && (
          <p role="status" className="text-sm">
            {info}
          </p>
        )}

        {gen.busy && rows.length === 0 ? (
          <div className="space-y-4" aria-busy="true">
            <GenerationProgress progress={gen.progress} fallback="Identifying stakeholders..." />
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="space-y-3">
            <p>No stakeholders yet.</p>
            {canEdit && (
              <div className="flex gap-2">
                <Button onClick={() => void suggest()}>Suggest stakeholders</Button>
                <Button variant="outline" onClick={add}>
                  Add manually
                </Button>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="register-stats">
              <span>{rows.length} stakeholders</span>
              {counts.map(([q, n]) => (
                <Badge key={q} variant="outline">
                  {QUADRANT_LABELS[q]}: {n}
                </Badge>
              ))}
              {canEdit && (
                <span className="ml-auto flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={gen.busy}
                    onClick={() => void suggest()}
                  >
                    Suggest more
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={add}>
                    <Plus className="size-4" /> Add stakeholder
                  </Button>
                </span>
              )}
            </div>
            {gen.busy && <GenerationProgress progress={gen.progress} fallback="Working..." />}

            <PowerInterestGrid
              items={rows}
              threshold={threshold}
              canEdit={canEdit}
              onScores={(id, scores) => update(id, scores)}
            />

            <section aria-label="Stakeholder register" className="space-y-2">
              <h2 className="text-lg font-semibold">Register</h2>
              <ul className="divide-y rounded-md border">
                {rows.map((r) => {
                  const expanded = open === r.id;
                  const linked = users.find((u) => u.id === r.linkedUserId);
                  return (
                    <li key={r.id} data-testid="stakeholder-row" className="space-y-3 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          aria-label="Stakeholder name"
                          className="max-w-56"
                          value={r.name}
                          disabled={!canEdit}
                          onChange={(e) => update(r.id, { name: e.target.value })}
                        />
                        <Input
                          aria-label={`Role on this project for ${r.name || "new stakeholder"}`}
                          className="max-w-64"
                          placeholder="Role on this project"
                          value={r.roleTitle}
                          disabled={!canEdit}
                          onChange={(e) => update(r.id, { roleTitle: e.target.value })}
                        />
                        <label className="flex items-center gap-1 text-sm">
                          Power
                          <select
                            aria-label={`Power of ${r.name || "new stakeholder"}`}
                            className="rounded border px-1 py-1"
                            value={r.power}
                            disabled={!canEdit}
                            onChange={(e) => update(r.id, { power: Number(e.target.value) })}
                          >
                            {SCORES.map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex items-center gap-1 text-sm">
                          Interest
                          <select
                            aria-label={`Interest of ${r.name || "new stakeholder"}`}
                            className="rounded border px-1 py-1"
                            value={r.interest}
                            disabled={!canEdit}
                            onChange={(e) => update(r.id, { interest: Number(e.target.value) })}
                          >
                            {SCORES.map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                        <select
                          aria-label={`Attitude of ${r.name || "new stakeholder"}`}
                          className="rounded border px-1 py-1 text-sm"
                          value={r.attitude}
                          disabled={!canEdit}
                          onChange={(e) =>
                            update(r.id, { attitude: e.target.value as StakeholderRow["attitude"] })
                          }
                        >
                          {ATTITUDES.map((a) => (
                            <option key={a} value={a}>
                              {ATTITUDE_LABELS[a]}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={`Quadrant of ${r.name || "new stakeholder"}`}
                          className="rounded border px-1 py-1 text-sm"
                          value={r.quadrant}
                          disabled={!canEdit}
                          onChange={(e) => moveTo(r.id, e.target.value as Quadrant)}
                        >
                          {QUADRANTS.map((q) => (
                            <option key={q} value={q}>
                              {QUADRANT_LABELS[q]}
                            </option>
                          ))}
                        </select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-expanded={expanded}
                          onClick={() => setOpen(expanded ? null : r.id)}
                        >
                          {expanded ? "Hide details" : "Details"}
                        </Button>
                        {canEdit && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove ${r.name || "new stakeholder"}`}
                            onClick={() => remove(r.id)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </div>
                      {expanded && (
                        <div className="grid gap-3 md:grid-cols-2">
                          <label className="grid gap-1 text-sm">
                            Key concerns
                            <Textarea
                              rows={2}
                              value={r.concerns}
                              disabled={!canEdit}
                              onChange={(e) => update(r.id, { concerns: e.target.value })}
                            />
                          </label>
                          <label className="grid gap-1 text-sm">
                            Engagement strategy
                            <Textarea
                              rows={2}
                              value={r.engagementStrategy}
                              disabled={!canEdit}
                              onChange={(e) => update(r.id, { engagementStrategy: e.target.value })}
                            />
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={r.isExternal}
                              disabled={!canEdit}
                              onChange={(e) => update(r.id, { isExternal: e.target.checked })}
                            />
                            External to the organization
                          </label>
                          <label className="grid gap-1 text-sm">
                            Linked person (optional)
                            <select
                              className="rounded border px-2 py-1.5"
                              value={r.linkedUserId ?? ""}
                              disabled={!canEdit}
                              onChange={(e) => {
                                const u = users.find((x) => x.id === e.target.value);
                                update(r.id, {
                                  linkedUserId: u?.id ?? null,
                                  contactEmail: u ? u.email : r.contactEmail,
                                });
                              }}
                            >
                              <option value="">Not linked</option>
                              {users.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.name} ({u.email})
                                </option>
                              ))}
                            </select>
                            {linked && (
                              <span className="text-muted-foreground">Linked to {linked.name}</span>
                            )}
                          </label>
                          <label className="grid gap-1 text-sm md:col-span-2">
                            Contact email (optional)
                            <Input
                              type="email"
                              value={r.contactEmail ?? ""}
                              disabled={!canEdit}
                              onChange={(e) =>
                                update(r.id, { contactEmail: e.target.value || null })
                              }
                            />
                          </label>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}

        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="flex items-center justify-between">
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={`/projects/${projectId}/wizard/3`} />}
          >
            Back
          </Button>
          <Button disabled={pending || gen.busy || (rows.length === 0 && canEdit)} onClick={next}>
            {pending ? "Saving..." : "Next: timeline"}
          </Button>
        </div>
      </div>
    </WizardShell>
  );
}
