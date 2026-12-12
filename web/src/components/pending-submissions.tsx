"use client";

import Link from "next/link";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { submitSolution } from "@/app/(app)/problems/[id]/actions";
import {
  PENDING_MAX_AGE_MS,
  dismissAnswer,
  noteFailure,
  onPendingChange,
  readAnswers,
  readPending,
  settle,
  type PendingSubmission,
} from "@/lib/pending-submissions";
import { formatRef } from "@/lib/submission-ref";

const FIRST_DELAY_MS = 2000;
const MAX_DELAY_MS = 30_000;

/**
 * In the root layout, so in every tab on every page (the error page too): sends each
 * press of 提交 that has no answer yet (src/lib/pending-submissions.ts) until the server
 * answers, sooner when the browser is back online or a press is added. Tabs may send
 * the same press at once; the server answers both alike.
 * And a banner: what is waiting, and the answers to presses that had to wait.
 */
export function PendingSubmissions() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = FIRST_DELAY_MS;
    let running = false;
    const sending = new Set<string>();

    const send = async (p: PendingSubmission) => {
      if (Date.now() - p.pressedAt > PENDING_MAX_AGE_MS) {
        settle(p, { ok: false, error: "未送出：等待超過 6 小時，請重新提交" });
        return true;
      }
      sending.add(p.key);
      try {
        settle(p, await submitSolution(p));
        return true;
      } catch {
        noteFailure(p.key);
        return false;
      } finally {
        sending.delete(p.key);
      }
    };

    const round = async () => {
      clearTimeout(timer);
      if (running) return;
      running = true;
      const results = await Promise.all(readPending().filter((p) => !sending.has(p.key)).map(send));
      running = false;
      delay = results.every(Boolean) ? FIRST_DELAY_MS : Math.min(delay * 2, MAX_DELAY_MS);
      // ±50 %: browsers that failed together (an outage, a 429) don't all come back in the same second.
      if (readPending().length > 0) timer = setTimeout(round, delay * (0.5 + Math.random()));
    };

    const soon = () => {
      delay = FIRST_DELAY_MS;
      void round();
    };
    const stop = onPendingChange(() => {
      if (readPending().some((p) => !sending.has(p.key) && p.failures === 0)) soon();
    });
    window.addEventListener("online", soon);
    void round();
    return () => {
      stop();
      window.removeEventListener("online", soon);
      clearTimeout(timer);
    };
  }, []);

  return <PendingBanner />;
}

function subscribe(fn: () => void) {
  return onPendingChange(fn);
}
const snapshot = () => (typeof window === "undefined" ? "" : JSON.stringify([readPending(), readAnswers()]));

/** What is pending (from every tab): [] on the server and while hydrating. */
export function usePendingSubmissions(): PendingSubmission[] {
  const state = useSyncExternalStore(subscribe, snapshot, () => "");
  return useMemo(() => (state ? (JSON.parse(state)[0] as PendingSubmission[]) : []), [state]);
}

function PendingBanner() {
  // "" on the server and while hydrating; the stored lists after.
  const state = useSyncExternalStore(subscribe, snapshot, () => "");
  if (!state) return null;
  const waiting = readPending().filter((p) => p.failures > 0);
  const late = readAnswers().filter((a) => a.late);
  if (waiting.length === 0 && late.length === 0) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-50 mx-auto mb-3 flex w-fit max-w-[calc(100%-1.5rem)] flex-col gap-1 rounded-md border border-zinc-300 bg-white px-4 py-2 text-sm shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
    >
      {waiting.length > 0 && (
        <p className="text-warning">
          {waiting.length} 筆提交等待送出：伺服器暫時無法連線，恢復後會自動送出，不用再按提交。請不要關閉這個網站。
        </p>
      )}
      {late.map((a) => (
        <p key={a.key} className="flex items-center gap-3">
          <span className={a.result.ok ? "text-success" : "text-danger"}>
            {a.result.ok ? (
              <>
                剛才等待的提交已送出：
                <Link href={`/submissions/${a.result.ref}`} className="font-mono underline">
                  {formatRef(a.result.ref)}
                </Link>
              </>
            ) : (
              `剛才等待的提交沒有送出：${a.result.error}`
            )}
          </span>
          <button type="button" onClick={() => dismissAnswer(a.key)} className="text-zinc-500 hover:underline">
            知道了
          </button>
        </p>
      ))}
    </div>
  );
}
