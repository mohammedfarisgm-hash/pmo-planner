"use client";

import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ChevronDown,
  ChevronRight,
  GripVertical,
  IndentDecrease,
  IndentIncrease,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  addActivity,
  addWorkstream,
  applyIdRemap,
  childrenOf,
  deleteActivity,
  deleteWorkstream,
  hasErrors,
  idRemap,
  indentActivity,
  moveActivity,
  outdentActivity,
  PlanOpError,
  pertExpected,
  planStats,
  removeDependency,
  renameWorkstream,
  setDependency,
  updateActivity,
  validatePlan,
} from "@/lib/plan/ops";
import { wouldCreateCycle } from "@/lib/plan/graph";
import {
  DEPENDENCY_TYPES,
  PROCESS_GROUP_LABELS,
  PROCESS_GROUPS,
  type DependencyType,
  type Plan,
  type PlanActivity,
  type ProcessGroup,
} from "@/lib/plan/types";
import {
  cleanUpStandardItemsAction,
  goToStepAction,
  savePlanAction,
} from "@/app/(app)/projects/wizard-actions";
import { cleanUpStandardItems } from "@/lib/plan/cleanup";
import { GenerationProgress, NoticeBanner, RepairsNote } from "./generation-ui";
import { useAutosave, useGenerate } from "./use-generate";
import { WizardShell } from "./wizard-shell";

const num = "w-16 text-right";

interface RowProps {
  /** Only given to the row that is open (its details need the whole plan). */
  plan?: Plan;
  a: PlanActivity;
  summary: boolean;
  depth: number;
  canEdit: boolean;
  expanded: boolean;
  issues: string[];
  onToggle: (id: string) => void;
  onChange: (id: string, patch: Partial<PlanActivity>) => void;
  onOp: (fn: (p: Plan) => Plan) => void;
}

/** The expanded part of a row. Its lists (the activity index and the possible predecessors) cost O(n^2) at 1,000 rows, so they are built only here, for the one row that is open. */
function Details({
  plan,
  a,
  canEdit,
  onChange,
  onOp,
}: {
  plan: Plan;
  a: PlanActivity;
  canEdit: boolean;
  onChange: RowProps["onChange"];
  onOp: RowProps["onOp"];
}) {
  const byId = useMemo(() => new Map(plan.activities.map((x) => [x.id, x])), [plan]);
  const candidates = useMemo(
    () =>
      plan.activities.filter(
        (c) =>
          c.id !== a.id &&
          !a.dependencies.some((d) => d.predecessorId === c.id) &&
          !wouldCreateCycle(plan.activities, c.id, a.id)
      ),
    [plan, a]
  );
  return (
    <div className="bg-muted/30 grid gap-3 p-3 pl-12 sm:grid-cols-2">
      <label className="grid gap-1 text-sm sm:col-span-2">
        Description
        <Textarea
          rows={2}
          value={a.description}
          disabled={!canEdit}
          onChange={(e) => onChange(a.id, { description: e.target.value })}
        />
      </label>
      <label className="grid gap-1 text-sm">
        Deliverable
        <Input
          value={a.deliverable}
          disabled={!canEdit}
          onChange={(e) => onChange(a.id, { deliverable: e.target.value })}
        />
      </label>
      <label className="grid gap-1 text-sm">
        Effort (person-hours)
        <Input
          type="number"
          min={0}
          value={a.effortHours ?? ""}
          disabled={!canEdit}
          onChange={(e) =>
            onChange(a.id, {
              effortHours: e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
            })
          }
        />
      </label>
      <div className="grid gap-1 text-sm">
        <label htmlFor={`snet-${a.id}`}>Start no earlier than</label>
        <div className="flex items-center gap-2">
          <Input
            id={`snet-${a.id}`}
            type="date"
            value={a.startNoEarlierThan ?? ""}
            disabled={!canEdit}
            onChange={(e) => onChange(a.id, { startNoEarlierThan: e.target.value || null })}
          />
          {a.startNoEarlierThan && canEdit && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChange(a.id, { startNoEarlierThan: null })}
            >
              Remove
            </Button>
          )}
        </div>
        <span className="text-muted-foreground text-xs">
          Optional. Work will not be scheduled before this day (links can still hold it later).
          Dragging a bar on the Gantt sets it too.
        </span>
      </div>
      <label className="grid gap-1 text-sm">
        Process group
        <select
          className="rounded-md border bg-transparent px-3 py-2"
          value={a.processGroup}
          disabled={!canEdit}
          onChange={(e) => onChange(a.id, { processGroup: e.target.value as ProcessGroup })}
        >
          {PROCESS_GROUPS.map((g) => (
            <option key={g} value={g}>
              {PROCESS_GROUP_LABELS[g]}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-end gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={a.isMilestone}
            disabled={!canEdit || a.isGate}
            onChange={(e) => onChange(a.id, { isMilestone: e.target.checked })}
          />
          Milestone
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={a.isGate}
            disabled={!canEdit}
            onChange={(e) => onChange(a.id, { isGate: e.target.checked })}
          />
          Approval gate
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!!a.finishBeforeEvent}
            disabled={!canEdit || a.isGate}
            onChange={(e) => onChange(a.id, { finishBeforeEvent: e.target.checked })}
          />
          As late as possible (finish just before Event Day 1)
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!!a.heldToLastEventDay}
            disabled={!canEdit || a.isGate}
            onChange={(e) => onChange(a.id, { heldToLastEventDay: e.target.checked })}
          />
          On the last event day (like an Execute Day)
        </label>
      </div>
      <div className="space-y-2 sm:col-span-2">
        <div className="text-sm font-medium">Predecessors</div>
        {a.dependencies.length === 0 && <div className="text-muted-foreground text-sm">None</div>}
        {a.dependencies.map((d) => {
          const pred = byId.get(d.predecessorId);
          return (
            <div key={d.predecessorId} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-48">
                {pred?.wbsCode} {pred?.name}
              </span>
              <select
                aria-label={`Dependency type from ${pred?.wbsCode}`}
                className="rounded-md border bg-transparent px-2 py-1"
                value={d.type}
                disabled={!canEdit}
                onChange={(e) =>
                  onOp((p) =>
                    setDependency(p, a.id, { ...d, type: e.target.value as DependencyType })
                  )
                }
              >
                {DEPENDENCY_TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <label className="flex items-center gap-1">
                Lag (days)
                <Input
                  type="number"
                  step={1}
                  className="w-20"
                  aria-label={`Lag from ${pred?.wbsCode}`}
                  value={d.lagDays}
                  disabled={!canEdit}
                  onChange={(e) =>
                    onOp((p) =>
                      setDependency(p, a.id, {
                        ...d,
                        lagDays: Math.trunc(Number(e.target.value) || 0),
                      })
                    )
                  }
                />
              </label>
              {canEdit && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onOp((p) => removeDependency(p, a.id, d.predecessorId))}
                >
                  Remove
                </Button>
              )}
            </div>
          );
        })}
        {canEdit && (
          <select
            aria-label={`Add predecessor to ${a.wbsCode}`}
            className="rounded-md border bg-transparent px-2 py-1 text-sm"
            value=""
            onChange={(e) =>
              e.target.value &&
              onOp((p) =>
                setDependency(p, a.id, {
                  predecessorId: e.target.value,
                  type: "FS",
                  lagDays: 0,
                })
              )
            }
          >
            <option value="">Add predecessor...</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.wbsCode} {c.name}
              </option>
            ))}
          </select>
        )}
        <div className="text-muted-foreground text-xs">
          Links that would create a circular dependency are not offered.
        </div>
      </div>
    </div>
  );
}

const NO_ISSUES: string[] = [];

/** Memoised: typing in one row re-renders that row, not all 1,000 (the parent passes stable handlers and a shared empty issue list). */
const Row = memo(function Row({
  plan,
  a,
  summary,
  depth,
  canEdit,
  expanded,
  issues,
  onToggle,
  onChange,
  onOp,
}: RowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: a.id,
    disabled: !canEdit,
  });
  const locked = !!a.standardKey;
  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
      }}
      className={`border-t ${issues.length ? "bg-red-50 dark:bg-red-950/20" : ""}`}
      data-testid="activity-row"
      data-wbs={a.wbsCode}
    >
      <div className="flex flex-wrap items-center gap-2 py-1.5" style={{ paddingLeft: depth * 20 }}>
        <button
          type="button"
          className="text-muted-foreground cursor-grab touch-none"
          aria-label={`Drag ${a.name}`}
          {...attributes}
          {...listeners}
          disabled={!canEdit}
        >
          <GripVertical className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => onToggle(a.id)}
          aria-expanded={expanded}
          aria-label={`${expanded ? "Hide" : "Show"} details for ${a.name}`}
          className="text-muted-foreground"
        >
          {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </button>
        <span className="w-14 shrink-0 font-mono text-xs">{a.wbsCode}</span>
        <Input
          aria-label={`Name of ${a.wbsCode}`}
          className="min-w-48 flex-1"
          value={a.name}
          disabled={!canEdit}
          onChange={(e) => onChange(a.id, { name: e.target.value })}
        />
        {a.isGate ? (
          <Badge>Gate</Badge>
        ) : a.isMilestone ? (
          <Badge variant="secondary">Milestone</Badge>
        ) : null}
        {locked && <Badge variant="outline">PMBOK</Badge>}
        {summary ? (
          <span className="text-muted-foreground w-52 text-xs">
            Summary: dates come from its children
          </span>
        ) : a.isMilestone ? (
          <span className="text-muted-foreground w-52 text-xs">0 days</span>
        ) : (
          <div
            className="flex items-center gap-1"
            title="Optimistic / most likely / pessimistic (working days)"
          >
            {(["durationO", "durationM", "durationP"] as const).map((k, i) => (
              <Input
                key={k}
                type="number"
                min={0}
                step="0.5"
                aria-label={`${["Optimistic", "Most likely", "Pessimistic"][i]} days for ${a.wbsCode}`}
                className={num}
                value={a[k]}
                disabled={!canEdit}
                onChange={(e) => onChange(a.id, { [k]: Math.max(0, Number(e.target.value) || 0) })}
              />
            ))}
            <span
              className="text-muted-foreground w-14 text-right text-xs"
              title="PERT expected duration"
            >
              {pertExpected(a.durationO, a.durationM, a.durationP).toFixed(1)}d
            </span>
          </div>
        )}
        <Input
          aria-label={`Owner role for ${a.wbsCode}`}
          className="w-40"
          placeholder="Owner role"
          value={a.ownerRole}
          disabled={!canEdit}
          onChange={(e) => onChange(a.id, { ownerRole: e.target.value })}
        />
        {canEdit && (
          <div className="flex items-center">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Indent ${a.name}`}
              onClick={() => onOp((p) => indentActivity(p, a.id))}
            >
              <IndentIncrease className="size-4" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Outdent ${a.name}`}
              onClick={() => onOp((p) => outdentActivity(p, a.id))}
            >
              <IndentDecrease className="size-4" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Add sub-activity under ${a.name}`}
              onClick={() =>
                onOp((p) => addActivity(p, { workstreamId: a.workstreamId, parentId: a.id }).plan)
              }
            >
              <Plus className="size-4" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Delete ${a.name}`}
              disabled={locked}
              title={
                locked
                  ? "Required PMBOK item: rename or edit it, but it cannot be deleted"
                  : "Delete"
              }
              onClick={() => onOp((p) => deleteActivity(p, a.id))}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        )}
      </div>
      {issues.length > 0 && (
        <ul className="text-destructive pb-1 pl-12 text-xs" role="alert">
          {issues.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      {expanded && plan && (
        <Details plan={plan} a={a} canEdit={canEdit} onChange={onChange} onOp={onOp} />
      )}
    </li>
  );
});

export function WbsEditor({
  projectId,
  initialPlan,
  reached,
  canEdit,
  banner,
}: {
  projectId: string;
  initialPlan: Plan;
  reached: number;
  canEdit: boolean;
  /** Shown above the editor (how the plan came from a template). */
  banner?: React.ReactNode;
}) {
  const router = useRouter();
  const [plan, setPlan] = useState<Plan>(initialPlan);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [opError, setOpError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [repairs, setRepairs] = useState<string[] | undefined>();
  const [askFor, setAskFor] = useState<{ wsId: string; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const gen = useGenerate();
  const latest = useRef(plan);
  useEffect(() => {
    latest.current = plan;
  });
  const started = useRef(false);

  const issues = useMemo(() => validatePlan(plan), [plan]);
  const errors = issues.filter((i) => i.severity === "error");
  const byActivity = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const i of errors)
      if (i.activityId) m.set(i.activityId, [...(m.get(i.activityId) ?? []), i.message]);
    return m;
  }, [errors]);
  const globalErrors = errors.filter((i) => !i.activityId);
  const stats = useMemo(() => planStats(plan), [plan]);
  // Which rows are summaries and how deep each one is, worked out ONCE per change of the plan (it was per row, per render).
  const layout = useMemo(() => {
    const byId = new Map(plan.activities.map((x) => [x.id, x]));
    const summary = new Set(plan.activities.map((x) => x.parentId).filter((v): v is string => !!v));
    const depth = new Map<string, number>();
    const depthOf = (id: string): number => {
      const known = depth.get(id);
      if (known !== undefined) return known;
      const parent = byId.get(id)?.parentId;
      const d = parent && byId.has(parent) ? depthOf(parent) + 1 : 0;
      depth.set(id, d);
      return d;
    };
    for (const x of plan.activities) depthOf(x.id);
    return { summary, depth };
  }, [plan]);
  // The list of ids handed to dnd-kit must keep its identity while the ids do not change: a new array on every keystroke
  // re-renders every sortable row (the context value changes), however well the rows are memoised.
  const idKey = plan.activities.map((a) => a.id).join("|");
  const sortableIds = useMemo(() => idKey.split("|"), [idKey]);
  const toggleExpanded = useCallback(
    (id: string) =>
      setExpanded((s) => {
        const n = new Set(s);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      }),
    []
  );
  // Duplicate standard items or a separate "Project Management" workstream (what older plans have): offered to be cleaned up.
  const cleanup = useMemo(() => cleanUpStandardItems(plan), [plan]);
  const [cleanedUp, setCleanedUp] = useState<string[] | null>(null);
  const blocked = hasErrors(issues);

  const autosave = useAutosave(async () => {
    if (!canEdit) return;
    const sent = latest.current;
    if (hasErrors(validatePlan(sent))) throw new Error("Fix the highlighted problems to save");
    const r = await savePlanAction(projectId, sent);
    if (!r.ok || !r.data) throw new Error(r.issues?.[0]?.message ?? r.error ?? "Could not save");
    const map = idRemap(sent, r.data.plan);
    // Keep edits made while saving; only swap temporary ids for real ones.
    setPlan((cur) => applyIdRemap(cur, map));
    setExpanded((cur) => new Set([...cur].map((id) => map.act.get(id) ?? id)));
  });

  // Empty project: generate the first plan automatically.
  useEffect(() => {
    if (!started.current && canEdit && initialPlan.activities.length === 0) {
      started.current = true;
      void generateAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function cleanUp() {
    setOpError(null);
    try {
      await autosave.flush();
      const r = await cleanUpStandardItemsAction(projectId);
      if (!r.ok || !r.data) throw new Error(r.error ?? "Could not clean up the plan");
      setPlan(r.data.plan);
      setCleanedUp([
        ...r.data.merged,
        ...r.data.moved.map((n) => `"${n}" moved next to the other standard items.`),
        ...r.data.removedWorkstreams.map((n) => `The empty "${n}" workstream was removed.`),
      ]);
      router.refresh();
    } catch (e) {
      setOpError(e instanceof Error ? e.message : "Could not clean up the plan");
    }
  }

  async function generateAll() {
    setOpError(null);
    try {
      const done = await gen.run({ task: "plan", projectId });
      setNotice(done.notice);
      setRepairs(done.repairs);
      router.refresh();
    } catch (e) {
      setOpError(e instanceof Error ? e.message : "Generation failed");
    }
  }

  async function section(
    mode: "regenerate_workstream" | "add_activities",
    workstreamId: string,
    request: string
  ) {
    setOpError(null);
    try {
      await autosave.flush().catch(() => {});
      const done = await gen.run({ task: "section", projectId, mode, workstreamId, request });
      setNotice(done.notice);
      setRepairs(done.repairs);
      if (done.plan) setPlan(done.plan);
      setAskFor(null);
    } catch (e) {
      setOpError(e instanceof Error ? e.message : "Generation failed");
    }
  }

  // All edits go through here. Ops are evaluated eagerly against the latest plan so an invalid
  // operation (e.g. a circular dependency) shows a message instead of throwing inside a state updater.
  // Stable handlers: the rows are memoised, so a handler that changed on every render would re-render all of them.
  const autosaveRef = useRef(autosave);
  useEffect(() => {
    autosaveRef.current = autosave;
  });
  const op = useCallback((fn: (p: Plan) => Plan) => {
    try {
      const next = fn(latest.current);
      latest.current = next;
      setPlan(next);
      setOpError(null);
      autosaveRef.current.schedule();
    } catch (e) {
      if (e instanceof PlanOpError) setOpError(e.message);
      else throw e;
    }
  }, []);
  const change = useCallback(
    (id: string, patch: Partial<PlanActivity>) => op((p) => updateActivity(p, id, patch)),
    [op]
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    op((p) => {
      const target = p.activities.find((x) => x.id === over.id);
      const moving = p.activities.find((x) => x.id === active.id);
      if (!target || !moving) return p;
      const order = p.activities.map((x) => x.id);
      const movingDown = order.indexOf(String(active.id)) < order.indexOf(String(over.id));
      const sibs = childrenOf(p, target.parentId, target.workstreamId).filter(
        (s) => s.id !== moving.id
      );
      const at = sibs.findIndex((s) => s.id === target.id);
      const index = at < 0 ? sibs.length : movingDown ? at + 1 : at;
      return moveActivity(p, moving.id, {
        workstreamId: target.workstreamId,
        parentId: target.parentId,
        index,
      });
    });
  }

  const status =
    autosave.status === "saving"
      ? "Saving..."
      : autosave.status === "saved"
        ? "Draft saved"
        : autosave.status === "error"
          ? `Not saved: ${autosave.error}`
          : "";

  const next = () =>
    startTransition(async () => {
      try {
        await autosave.flush();
      } catch {
        return setOpError("Fix the problems above before continuing.");
      }
      const s = await goToStepAction(projectId, 4);
      if (!s.ok) return setOpError(s.error ?? "Could not continue");
      router.push(`/projects/${projectId}/wizard/4`);
    });

  const generating = gen.busy && plan.activities.length === 0;

  return (
    <WizardShell projectId={projectId} step={3} reached={reached} saveSlot={status}>
      <div className="space-y-5">
        {banner}
        <p className="text-muted-foreground max-w-3xl text-sm">
          Workstreams and activities organised under the PMBOK process groups. Edit anything:
          rename, change durations (optimistic / most likely / pessimistic, in working days),
          reorder or nest by dragging, and set dependencies. Dates are calculated later by the
          scheduler, never by the AI.
        </p>
        <NoticeBanner message={notice} />
        <RepairsNote repairs={repairs} />
        {gen.busy && plan.activities.length > 0 && (
          <GenerationProgress progress={gen.progress} fallback="Working..." />
        )}

        {generating ? (
          <div className="space-y-3" aria-busy="true">
            <GenerationProgress
              progress={gen.progress}
              fallback="Generating workstreams and activities..."
            />
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : plan.activities.length === 0 ? (
          <div className="space-y-3">
            <p>No plan yet.</p>
            {canEdit && <Button onClick={() => void generateAll()}>Generate work breakdown</Button>}
          </div>
        ) : (
          <>
            <div
              className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm"
              data-testid="plan-stats"
            >
              <span>{stats.workstreams} workstreams</span>
              <span>{stats.leafTasks} tasks</span>
              <span>{stats.milestones} milestones</span>
              <span>{stats.gates} gates</span>
              <span title="Sum of most-likely durations of all tasks (not the project length: tasks overlap)">
                {stats.totalMostLikelyDays} task-days
              </span>
              <span>{stats.totalPertDays.toFixed(0)} PERT task-days</span>
            </div>
            {blocked && (
              <div
                role="alert"
                className="border-destructive/50 text-destructive rounded-md border p-3 text-sm"
              >
                <div className="font-medium">Fix these problems to continue ({errors.length})</div>
                {globalErrors.map((i) => (
                  <div key={i.message}>{i.message}</div>
                ))}
                {globalErrors.length === 0 && <div>See the highlighted activities below.</div>}
              </div>
            )}
            {canEdit && cleanup.changed && (
              <section
                aria-label="Clean up standard items"
                data-testid="cleanup-standard-items"
                className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"
              >
                <p className="font-medium">
                  This plan has standard items that appear more than once.
                </p>
                <ul className="list-disc pl-5">
                  {cleanup.merged.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                  {cleanup.removedWorkstreams.map((w) => (
                    <li key={w}>The separate &quot;{w}&quot; workstream would be removed.</li>
                  ))}
                </ul>
                <Button
                  type="button"
                  size="sm"
                  disabled={gen.busy || pending}
                  onClick={() => void cleanUp()}
                >
                  Clean up standard items
                </Button>
              </section>
            )}
            {cleanedUp && cleanedUp.length > 0 && (
              <p role="status" className="text-sm" data-testid="cleanup-done">
                Cleaned up: {cleanedUp.join(" ")}
              </p>
            )}
            <DndContext
              id="wbs-dnd"
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={onDragEnd}
            >
              <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
                {plan.workstreams.map((w, wi) => {
                  const rows = plan.activities.filter((a) => a.workstreamId === w.id);
                  return (
                    <section
                      key={w.id}
                      className="rounded-md border"
                      aria-label={`Workstream ${wi + 1}: ${w.name}`}
                      data-testid="workstream"
                    >
                      <header className="flex flex-wrap items-center gap-2 p-3">
                        <span className="font-mono text-sm">{wi + 1}</span>
                        <Input
                          aria-label={`Name of workstream ${wi + 1}`}
                          className="min-w-48 flex-1 font-medium"
                          value={w.name}
                          disabled={!canEdit}
                          onChange={(e) =>
                            op((p) => renameWorkstream(p, w.id, e.target.value || w.name))
                          }
                        />
                        <span className="text-muted-foreground text-xs">
                          {rows.length} activities
                        </span>
                        {canEdit && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => op((p) => addActivity(p, { workstreamId: w.id }).plan)}
                            >
                              <Plus className="size-4" /> Activity
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={gen.busy}
                              onClick={() => setAskFor({ wsId: w.id, text: "" })}
                            >
                              <Sparkles className="size-4" /> Ask AI to add
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={gen.busy}
                              onClick={() => void section("regenerate_workstream", w.id, "")}
                            >
                              Regenerate this stream
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={`Delete workstream ${w.name}`}
                              onClick={() => op((p) => deleteWorkstream(p, w.id))}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </>
                        )}
                      </header>
                      {askFor?.wsId === w.id && (
                        <form
                          className="flex gap-2 border-t p-3"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void section("add_activities", w.id, askFor.text);
                          }}
                        >
                          <Input
                            autoFocus
                            aria-label="What should the AI add?"
                            placeholder='e.g. "add activities for the VIP reception"'
                            value={askFor.text}
                            onChange={(e) => setAskFor({ wsId: w.id, text: e.target.value })}
                          />
                          <Button type="submit" disabled={gen.busy}>
                            Add
                          </Button>
                          <Button type="button" variant="ghost" onClick={() => setAskFor(null)}>
                            Cancel
                          </Button>
                        </form>
                      )}
                      <ul>
                        {rows.map((a) => (
                          <Row
                            key={a.id}
                            plan={expanded.has(a.id) ? plan : undefined}
                            a={a}
                            summary={layout.summary.has(a.id)}
                            depth={layout.depth.get(a.id) ?? 0}
                            canEdit={canEdit}
                            expanded={expanded.has(a.id)}
                            issues={byActivity.get(a.id) ?? NO_ISSUES}
                            onToggle={toggleExpanded}
                            onChange={change}
                            onOp={op}
                          />
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </SortableContext>
            </DndContext>
            {canEdit && (
              <Button type="button" variant="outline" onClick={() => op((p) => addWorkstream(p))}>
                <Plus className="size-4" /> Add workstream
              </Button>
            )}
          </>
        )}

        {opError && (
          <p role="alert" className="text-destructive text-sm">
            {opError}
          </p>
        )}
        <div className="flex items-center justify-between">
          <Button variant="outline" onClick={() => router.push(`/projects/${projectId}/wizard/2`)}>
            Back
          </Button>
          <Button
            disabled={pending || gen.busy || blocked || plan.activities.length === 0}
            onClick={next}
          >
            {pending ? "Saving..." : "Next: stakeholders"}
          </Button>
        </div>
      </div>
    </WizardShell>
  );
}
