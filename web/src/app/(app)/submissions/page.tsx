import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { casesLabel, pointsLabel } from "@/lib/scoring";
import { formatRef } from "@/lib/submission-ref";
import { listMySubmissions } from "@/lib/submissions";
import { isFinal } from "@/lib/verdicts";
import { Narrow } from "../narrow";
import { VerdictBadge } from "../verdict-badge";
import { AutoRefresh } from "./auto-refresh";
import { examLock, examsHere } from "@/lib/exam";

export const metadata: Metadata = { title: "我的提交 | CAAT OJ" };

const dateTimeFormat = new Intl.DateTimeFormat("zh-TW", {
  dateStyle: "short",
  timeStyle: "medium",
  hourCycle: "h23",
  timeZone: "Asia/Taipei",
});

export default function MySubmissionsPage() {
  return (
    <Narrow>
      <div className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">我的提交</h1>
        <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
          <SubmissionList />
        </Suspense>
      </div>
    </Narrow>
  );
}

async function SubmissionList() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  // During an exam: only its submissions, from where it may be taken (src/lib/exam.ts).
  const lock = await examLock(user.id);

  const list = await listMySubmissions(user, { limit: 100, assignmentIds: lock ? examsHere(lock) : undefined });
  if (list.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
        目前還沒有提交。
      </p>
    );
  }

  return (
    <>
      <AutoRefresh active={list.some((s) => !isFinal(s.verdict))} />
      <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2 font-medium">#</th>
              <th className="px-4 py-2 font-medium">題目</th>
              <th className="px-4 py-2 font-medium">作業</th>
              <th className="px-4 py-2 font-medium">結果</th>
              <th className="px-4 py-2 text-right font-medium">得分</th>
              <th className="px-4 py-2 text-right font-medium whitespace-nowrap">時間／記憶體</th>
              <th className="px-4 py-2 font-medium">提交時間</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {list.map((s) => (
              <tr key={s.ref}>
                <td className="px-4 py-2">
                  <Link href={`/submissions/${s.ref}`} className="font-mono underline-offset-4 hover:underline">
                    {formatRef(s.ref)}
                  </Link>
                </td>
                <td className="px-4 py-2">
                  <Link
                    href={`/problems/${s.problemId}${s.assignmentId ? `?a=${s.assignmentId}` : ""}`}
                    className="underline-offset-4 hover:underline"
                  >
                    {s.problemTitle}
                  </Link>
                </td>
                <td className="px-4 py-2 text-zinc-500">{s.assignmentTitle ?? "練習"}</td>
                <td className="px-4 py-2">
                  <VerdictBadge verdict={s.verdict} />
                </td>
                <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">
                  {pointsLabel(s) ?? casesLabel(s) ?? "—"}
                </td>
                <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap text-zinc-500">
                  {s.timeMs !== null ? `${s.timeMs} ms · ${(s.memoryKb! / 1024).toFixed(1)} MB` : "—"}
                </td>
                <td className="px-4 py-2 tabular-nums whitespace-nowrap text-zinc-500">
                  {dateTimeFormat.format(s.createdAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
