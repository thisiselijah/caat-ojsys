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
 * then polled while any is still being judged. `recent` is null until the first answer.
 */
export function useRecentSubmissions(problemId: number) {
  const [recent, setRecent] = useState<RecentSubmission[] | null>(null);
  const [round, setRound] = useState(0);
  const judging = recent?.some((s) => !isFinal(s.verdict)) ?? false;

  useEffect(() => {
    let cancelled = false;
    const refresh = () =>
      fetchRecent(problemId).then((data) => {
        if (!cancelled && data) setRecent(data);
      });
    void refresh();
    const timer = judging ? setInterval(refresh, POLL_MS) : undefined;
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [problemId, judging, round]);

  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { recent, judging, reload };
}

const timeFormat = new Intl.DateTimeFormat("zh-TW", { timeStyle: "medium", hourCycle: "h23", timeZone: "Asia/Taipei" });

export function RecentSubmissionsTable({ recent }: { recent: RecentSubmission[] | null }) {
  if (recent === null) return <p className="px-3 py-2 text-zinc-500">載入中…</p>;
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
