"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useGenerate } from "./use-generate";
import { GenerationProgress, NoticeBanner, RepairsNote } from "./generation-ui";

/**
 * After a save, rows created with a temporary `new-` id come back with real ones, in the order they
 * were sent. Returns old-id to new-id for the rows that were just created.
 */
export function newIdMap(sent: { id: string }[], returned: { id: string }[]) {
  const had = new Set(sent.filter((s) => !s.id.startsWith("new-")).map((s) => s.id));
  const created = returned.filter((r) => !had.has(r.id));
  const fresh = sent.filter((s) => s.id.startsWith("new-"));
  return new Map(
    fresh.map((s, i) => [s.id, created[i]?.id] as const).filter(([, v]) => !!v)
  ) as Map<string, string>;
}

/**
 * "Generate" controls shared by the three tabs. The first button only fills what is missing, so a
 * user's edits are never overwritten; replacing everything is a separate, confirmed action.
 */
export function GenerateBar({
  projectId,
  task,
  label,
  hasData,
  canEdit,
  flush,
}: {
  projectId: string;
  task: "raci" | "risks" | "comms";
  label: string;
  hasData: boolean;
  canEdit: boolean;
  /** Pending edits must reach the server before it merges generated data. */
  flush: () => Promise<void>;
}) {
  const router = useRouter();
  const t = useTranslations("wizard.generation");
  const tc = useTranslations("wizard.common");
  const gen = useGenerate();
  const [notice, setNotice] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [repairs, setRepairs] = useState<string[] | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const run = async (replace: boolean) => {
    setError(null);
    setInfo(null);
    setConfirming(false);
    try {
      await flush();
      const done = await gen.run({ task, projectId, replace });
      setNotice(done.notice);
      setRepairs(done.repairs);
      setInfo(
        done.added === 0
          ? t("nothingToAdd")
          : replace
            ? t("replaced")
            : t(task === "raci" ? "addedActivities" : "addedItems", { n: done.added ?? 0 })
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("failed"));
    }
  };

  if (!canEdit && !hasData) return null;
  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => void run(false)} disabled={gen.busy}>
            {hasData ? t("fillGaps") : label}
          </Button>
          {hasData &&
            (confirming ? (
              <span className="flex items-center gap-2 text-sm" role="alert">
                {t("replaceWarning")}
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => void run(true)}
                >
                  {t("replaceAll")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirming(false)}
                >
                  {tc("cancel")}
                </Button>
              </span>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirming(true)}
                disabled={gen.busy}
              >
                {t("regenerateAll")}
              </Button>
            ))}
        </div>
      )}
      {gen.busy && <GenerationProgress progress={gen.progress} fallback={tc("working")} />}
      <NoticeBanner message={notice} />
      {info && (
        <p role="status" className="text-sm">
          {info}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <RepairsNote repairs={repairs} />
    </div>
  );
}
