"use client";

import { useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { enumLabel } from "@/i18n/enum-label";
import { dirOf, localeOfTag } from "@/i18n/config";
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@/lib/utils";
import { MAX_SCORE, MIN_SCORE, placeInQuadrant, type Quadrant } from "@/lib/stakeholders/model";

export interface GridItem {
  id: string;
  name: string;
  power: number;
  interest: number;
  quadrant: Quadrant;
}

/** Display order: power rises upwards, interest rises to the right. */
const LAYOUT: Quadrant[][] = [
  ["KEEP_SATISFIED", "MANAGE_CLOSELY"],
  ["MONITOR", "KEEP_INFORMED"],
];

const TONE: Record<Quadrant, string> = {
  MANAGE_CLOSELY: "bg-red-50 dark:bg-red-950/30",
  KEEP_SATISFIED: "bg-amber-50 dark:bg-amber-950/30",
  KEEP_INFORMED: "bg-sky-50 dark:bg-sky-950/30",
  MONITOR: "bg-muted/40",
};

const clamp = (n: number) => Math.min(MAX_SCORE, Math.max(MIN_SCORE, n));

function Chip({
  item,
  canEdit,
  onScores,
  onKeyMove,
}: {
  item: GridItem;
  canEdit: boolean;
  onScores: (id: string, scores: { power: number; interest: number }) => void;
  /** Called before a keyboard move, so the grid can put focus back on the chip afterwards. */
  onKeyMove: (id: string) => void;
}) {
  const t = useTranslations("stakeholderGrid");
  const te = useTranslations("enums");
  // The grid mirrors in a right-to-left language: interest then rises to the LEFT, and so do the arrow keys.
  // (`useLocale()` gives the formatter tag, not the bare language.)
  const towardsHigherInterest = dirOf(localeOfTag(useLocale())) === "rtl" ? -1 : 1;
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: item.id,
    disabled: !canEdit,
  });

  // Keyboard path: arrows change the scores (up/down power, left/right interest).
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!canEdit) return;
    const delta: Record<string, [number, number]> = {
      ArrowUp: [1, 0],
      ArrowDown: [-1, 0],
      ArrowRight: [0, towardsHigherInterest],
      ArrowLeft: [0, -towardsHigherInterest],
    };
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    onKeyMove(item.id);
    onScores(item.id, {
      power: clamp(item.power + d[0]),
      interest: clamp(item.interest + d[1]),
    });
  };

  return (
    <button
      ref={setNodeRef}
      type="button"
      data-testid="grid-chip"
      data-stakeholder={item.name}
      data-chip-id={item.id}
      {...attributes}
      {...listeners}
      onKeyDown={onKeyDown}
      aria-label={
        t("chip", {
          name: item.name,
          power: item.power,
          interest: item.interest,
          quadrant: enumLabel(te, "quadrant", item.quadrant),
        }) + (canEdit ? " " + t("chipHelp") : "")
      }
      style={{ transform: CSS.Translate.toString(transform) }}
      className={cn(
        "bg-background rounded-full border px-3 py-1 text-start text-xs shadow-sm",
        canEdit ? "cursor-grab touch-none" : "cursor-default",
        isDragging && "relative z-50 cursor-grabbing shadow-lg"
      )}
    >
      <span className="font-medium">{item.name}</span>{" "}
      <span className="text-muted-foreground">
        {t("scores", { power: item.power, interest: item.interest })}
      </span>
    </button>
  );
}

function Cell({
  quadrant,
  items,
  canEdit,
  onScores,
  onKeyMove,
}: {
  quadrant: Quadrant;
  items: GridItem[];
  canEdit: boolean;
  onScores: (id: string, scores: { power: number; interest: number }) => void;
  onKeyMove: (id: string) => void;
}) {
  const t = useTranslations("stakeholderGrid");
  const te = useTranslations("enums");
  const { setNodeRef, isOver } = useDroppable({ id: quadrant });
  return (
    <section
      ref={setNodeRef}
      data-testid={`grid-quadrant-${quadrant}`}
      aria-label={t("cell", { quadrant: enumLabel(te, "quadrant", quadrant), n: items.length })}
      className={cn(
        "min-h-36 space-y-2 rounded-md border p-3 transition-colors",
        TONE[quadrant],
        isOver && "ring-primary ring-2"
      )}
    >
      <header>
        <h3 className="text-sm font-semibold">{enumLabel(te, "quadrant", quadrant)}</h3>
        <p className="text-foreground/80 text-xs">{t(`hints.${quadrant}`)}</p>
      </header>
      <div className="flex flex-wrap gap-2">
        {items.map((it) => (
          <Chip key={it.id} item={it} canEdit={canEdit} onScores={onScores} onKeyMove={onKeyMove} />
        ))}
      </div>
    </section>
  );
}

/**
 * The power/interest grid. Dragging a stakeholder into another quadrant (or using
 * the arrow keys on a focused one) changes their power and interest, and the
 * register follows. "High" means at or above the organization's threshold.
 */
export function PowerInterestGrid({
  items,
  threshold,
  canEdit,
  onScores,
}: {
  items: GridItem[];
  threshold: number;
  canEdit: boolean;
  onScores: (id: string, scores: { power: number; interest: number }) => void;
}) {
  const t = useTranslations("stakeholderGrid");
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null);

  // A chip that moves to another quadrant is a new element, which would drop keyboard focus:
  // put it back so the arrow keys can be pressed repeatedly.
  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    const el = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-chip-id]") ?? []).find(
      (n) => n.dataset.chipId === id
    );
    el?.focus();
  });

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over) return;
    const item = items.find((i) => i.id === e.active.id);
    const target = e.over.id as Quadrant;
    if (!item || item.quadrant === target) return;
    onScores(item.id, placeInQuadrant(item, target, threshold));
  };

  return (
    <div className="space-y-2" ref={root}>
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="text-muted-foreground text-xs">{t("high", { threshold })}</p>
      </div>
      <div className="grid grid-cols-[auto_1fr] gap-2">
        <div
          className="text-muted-foreground flex rotate-180 items-center text-xs [writing-mode:vertical-rl]"
          aria-hidden
        >
          {t("powerAxis")}
        </div>
        {/* A new DndContext id keeps server and client ids identical (no hydration warning). */}
        <DndContext id="power-interest-grid" sensors={sensors} onDragEnd={onDragEnd}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {LAYOUT.flat().map((q) => (
              <Cell
                key={q}
                quadrant={q}
                items={items.filter((i) => i.quadrant === q)}
                canEdit={canEdit}
                onScores={onScores}
                onKeyMove={(id) => (refocus.current = id)}
              />
            ))}
          </div>
        </DndContext>
        <div />
        <div className="text-muted-foreground text-center text-xs" aria-hidden>
          {t("interestAxis")}
        </div>
      </div>
    </div>
  );
}
