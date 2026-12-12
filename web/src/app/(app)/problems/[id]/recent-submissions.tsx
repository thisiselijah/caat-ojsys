"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ScoringMode, Verdict } from "@/db/schema";
import { casesLabel, pointsLabel } from "@/lib/scoring";
import { formatRef } from "@/lib/submission-ref";
import { isFinal } from "@/lib/verdicts";
import { VerdictBadge } from "../../verdict-badge";

type RecentSubmission = {
  ref: string;
  verdict: Verdict;
  passed: number;
  total: number;
  maxPoints: number | null;
  scoring: ScoringMode | null;
  timeMs: number | null;
  memoryKb: number | null;
  assignmentTitle: string | null;
  createdAt: string;
};

const POLL_MS = 1500;
/** With nothing being judged: another tab (or its pending sender) may still add one. */
const SLOW_POLL_MS = 30_000;

async function fetchRecent(problemId: number): Promise<RecentSubmission[] | null> {
  try {
    const res = await fetch(`/api/submissions?problemId=${problemId}`, { cache: "no-store" });
    return res.ok ? await res.json() : null;
  } catch {
    return null; // offline for a moment: keep showing what we have
  }
}

/**
 * The user's recent submissions to this problem: loaded on mount and on `reload()`,
 * polled often while any is still being judged, slowly otherwise, and when the tab is
 * looked at again. `recent` is null until the first answer. `stale`: the last refresh
 * failed, so what shows may be old (verification/Outage.tla HonestList).
 */
export function useRecentSubmissions(problemId: number) {
  const [recent, setRecent] = useState<RecentSubmission[] | null>(null);
  const [stale, setStale] = useState(false);
  const [round, setRound] = useState(0);
  const judging = recent?.some((s) => !isFinal(s.verdict)) ?? false;

  useEffect(() => {
    let cancelled = false;
    const refresh = () =>
      fetchRecent(problemId).then((data) => {
        if (cancelled) return;
        setStale(data === null);
        if (data) setRecent(data);
      });
    const onFocus = () => document.visibilityState === "visible" && void refresh();
    void refresh();
    const timer = setInterval(refresh, judging ? POLL_MS : SLOW_POLL_MS);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [problemId, judging, round]);

  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { recent, judging, reload, stale };
}

const timeFormat = new Intl.DateTimeFormat("zh-TW", { timeStyle: "medium", hourCycle: "h23", timeZone: "Asia/Taipei" });

export function RecentSubmissionsTable({ recent, stale }: { recent: RecentSubmission[] | null; stale: boolean }) {
  const warning = stale && (
    <p role="status" className="px-3 py-1.5 text-xs text-warning">
      無法更新：伺服器暫時無法連線，下面可能不是最新的結果，恢復後會自動更新。
    </p>
  );
  if (recent === null) return warning || <p className="px-3 py-2 text-zinc-500">載入中…</p>;
  if (warning) return (
    <>
      {warning}
      <RecentSubmissionsTable recent={recent} stale={false} />
    </>
  );
  if (recent.length === 0) return <p className="px-3 py-2 text-zinc-500">還沒有提交。</p>;

  return (
    <table className="w-full">
      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
        {recent.map((s) => (
          <tr key={s.ref}>
            <td className="px-3 py-1.5">
              <Link href={`/submissions/${s.ref}`} className="font-mono text-zinc-500 hover:underline">
                {formatRef(s.ref)}
              </Link>
            </td>
            <td className="py-1.5">
              <VerdictBadge verdict={s.verdict} />
            </td>
            <td className="py-1.5 tabular-nums" title={casesLabel(s) ?? undefined}>
              {pointsLabel(s) ?? casesLabel(s) ?? ""}
            </td>
            <td className="py-1.5 tabular-nums text-zinc-500">
              {s.timeMs !== null && `${s.timeMs} ms`}
              {s.memoryKb !== null && ` · ${(s.memoryKb / 1024).toFixed(1)} MB`}
            </td>
            <td className="max-w-28 truncate py-1.5 text-zinc-500">{s.assignmentTitle ?? "練習"}</td>
            <td className="px-3 py-1.5 text-right tabular-nums text-zinc-400">
              {timeFormat.format(new Date(s.createdAt))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
