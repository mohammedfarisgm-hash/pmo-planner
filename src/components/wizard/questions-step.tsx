"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { goToStepAction, saveAnswersAction } from "@/app/(app)/projects/wizard-actions";
import { useAutosave, useGenerate } from "./use-generate";
import { GenerationProgress, NoticeBanner } from "./generation-ui";
import { WizardShell } from "./wizard-shell";

export interface QuestionRow {
  id: string;
  question: string;
  rationale: string | null;
  options: string[] | null;
  answer: string | null;
  skipped: boolean;
}

export function QuestionsStep({
  projectId,
  initial,
  reached,
  canEdit,
}: {
  projectId: string;
  initial: QuestionRow[];
  reached: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const t = useTranslations("wizard.questions");
  const tc = useTranslations("wizard.common");
  const [rows, setRows] = useState<QuestionRow[]>(initial);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const gen = useGenerate();
  const started = useRef(false);
  const latest = useRef(rows);
  useEffect(() => {
    latest.current = rows;
  });

  const autosave = useAutosave(async () => {
    const r = await saveAnswersAction(
      projectId,
      latest.current.map((q) => ({ id: q.id, answer: q.answer, skipped: q.skipped }))
    );
    if (!r.ok) throw new Error(r.error ?? tc("couldNotSave"));
  });

  const load = async () => {
    setError(null);
    try {
      const done = await gen.run({ task: "questions", projectId });
      setNotice(done.notice);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("couldNotLoad"));
    }
  };

  // First visit with no questions yet: generate them automatically.
  useEffect(() => {
    if (!started.current && canEdit && initial.length === 0) {
      started.current = true;
      void load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (id: string, patch: Partial<QuestionRow>) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    autosave.schedule();
  };

  const next = () =>
    startTransition(async () => {
      setError(null);
      try {
        await autosave.flush();
      } catch {
        return setError(t("couldNotSaveAnswers"));
      }
      const s = await goToStepAction(projectId, 3);
      if (!s.ok) return setError(s.error ?? tc("couldNotContinue"));
      router.push(`/projects/${projectId}/wizard/3`);
    });

  const status =
    autosave.status === "saving"
      ? tc("saving")
      : autosave.status === "saved"
        ? tc("draftSaved")
        : autosave.status === "error"
          ? tc("notSaved", { error: autosave.error ?? "" })
          : "";

  return (
    <WizardShell projectId={projectId} step={2} reached={reached} saveSlot={status}>
      <div className="max-w-3xl space-y-6">
        <p className="text-muted-foreground text-sm">{t("intro")}</p>
        <NoticeBanner message={notice} />
        {gen.busy && rows.length === 0 ? (
          <div className="space-y-4" aria-busy="true">
            <GenerationProgress progress={gen.progress} fallback={t("reviewing")} />
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="space-y-3">
            <p>{t("none")}</p>
            {canEdit && <Button onClick={() => void load()}>{t("generate")}</Button>}
          </div>
        ) : (
          <ol className="space-y-5">
            {rows.map((q, i) => (
              <li key={q.id} className="space-y-2 rounded-md border p-4">
                <div className="font-medium">
                  {i + 1}. {q.question}
                </div>
                {q.rationale && (
                  <div className="text-muted-foreground text-sm">
                    {t("why", { rationale: q.rationale })}
                  </div>
                )}
                {q.options && q.options.length > 0 && (
                  <div
                    className="flex flex-wrap gap-2"
                    role="group"
                    aria-label={t("quickAnswers", { n: i + 1 })}
                  >
                    {q.options.map((o) => (
                      <Button
                        key={o}
                        type="button"
                        size="sm"
                        variant={q.answer === o && !q.skipped ? "default" : "outline"}
                        disabled={!canEdit}
                        onClick={() => update(q.id, { answer: o, skipped: false })}
                      >
                        {o}
                      </Button>
                    ))}
                  </div>
                )}
                <Textarea
                  rows={2}
                  aria-label={t("answerTo", { n: i + 1 })}
                  value={q.skipped ? "" : (q.answer ?? "")}
                  disabled={!canEdit || q.skipped}
                  onChange={(e) => update(q.id, { answer: e.target.value, skipped: false })}
                  placeholder={q.skipped ? t("skipped") : t("typeAnswer")}
                />
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={q.skipped}
                    disabled={!canEdit}
                    onChange={(e) =>
                      update(q.id, {
                        skipped: e.target.checked,
                        answer: e.target.checked ? null : q.answer,
                      })
                    }
                  />
                  {t("skip")}
                </label>
              </li>
            ))}
          </ol>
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
            render={<Link href={`/projects/${projectId}/wizard/1`} />}
          >
            {tc("back")}
          </Button>
          <div className="flex gap-3">
            {canEdit && rows.length > 0 && (
              <Button variant="outline" disabled={gen.busy || pending} onClick={() => void load()}>
                {t("askAgain")}
              </Button>
            )}
            <Button disabled={pending || gen.busy || (rows.length === 0 && canEdit)} onClick={next}>
              {pending ? tc("saving") : t("next")}
            </Button>
          </div>
        </div>
      </div>
    </WizardShell>
  );
}
