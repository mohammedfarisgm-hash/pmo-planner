"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

export interface GenerateDone {
  source: "ai" | "template";
  notice: string | null;
  repairs?: string[];
  /** Stakeholders task: how many new stakeholders were added to the register. */
  added?: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  plan?: any;
}

type Body =
  | { task: "questions"; projectId: string }
  | { task: "plan"; projectId: string }
  | { task: "stakeholders"; projectId: string }
  | { task: "raci" | "risks" | "comms"; projectId: string; replace?: boolean }
  | {
      task: "section";
      projectId: string;
      mode: "regenerate_workstream" | "add_activities";
      workstreamId: string;
      request: string;
    };

/**
 * Calls the streaming generation endpoint and exposes live progress messages.
 * `run` resolves with the final result or rejects with a user-safe message.
 */
export function useGenerate() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  // The words of a failure, kept in a ref so that `run` stays the same function between renders.
  const t = useTranslations("wizard.generation");
  const words = useRef({ expired: "", failedRetry: "", failed: "", ended: "" });
  useEffect(() => {
    words.current = {
      expired: t("sessionExpired"),
      failedRetry: t("failedRetry"),
      failed: t("failed"),
      ended: t("endedUnexpectedly"),
    };
  });

  const run = useCallback(
    async (
      body: Body & { override?: { providerId: string; model?: string } | null }
    ): Promise<GenerateDone> => {
      setBusy(true);
      setProgress([]);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch("/api/wizard/generate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body)
          throw new Error(res.status === 401 ? words.current.expired : words.current.failedRetry);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let done: GenerateDone | null = null;
        for (;;) {
          const { value, done: finished } = await reader.read();
          if (finished) break;
          buf += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const msg = JSON.parse(line) as {
              type: string;
              message?: string;
              error?: string;
            } & Partial<GenerateDone>;
            if (msg.type === "progress" && msg.message)
              setProgress((p) => (p.at(-1) === msg.message ? p : [...p, msg.message!]));
            else if (msg.type === "error") throw new Error(msg.error ?? words.current.failed);
            else if (msg.type === "done")
              done = {
                source: msg.source ?? "ai",
                notice: msg.notice ?? null,
                repairs: msg.repairs,
                added: msg.added,
                plan: msg.plan,
              };
          }
        }
        if (!done) throw new Error(words.current.ended);
        return done;
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    []
  );

  const cancel = useCallback(() => abortRef.current?.abort(), []);
  return { run, busy, progress, cancel };
}

/** Debounced autosave with a visible status. `save` should throw on failure. */
export function useAutosave(save: () => Promise<void>, delay = 800) {
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const saveRef = useRef(save);
  const tc = useTranslations("wizard.common");
  const couldNotSave = useRef("");
  useEffect(() => {
    saveRef.current = save;
    couldNotSave.current = tc("couldNotSave");
  });

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    // Serialise saves so a slow earlier response can't overwrite a newer one.
    await inflight.current?.catch(() => {});
    setStatus("saving");
    const p = (async () => {
      try {
        await saveRef.current();
        setStatus("saved");
        setError(null);
      } catch (e) {
        setStatus("error");
        setError(e instanceof Error ? e.message : couldNotSave.current);
        throw e;
      }
    })();
    inflight.current = p;
    await p;
  }, []);

  // Unsaved edits exist while a save is pending or has failed: ask the browser to confirm before the tab closes.
  const dirty = status === "saving" || status === "error";
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const schedule = useCallback(() => {
    setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush().catch(() => {}), delay);
  }, [flush, delay]);

  return { status, error, schedule, flush };
}
