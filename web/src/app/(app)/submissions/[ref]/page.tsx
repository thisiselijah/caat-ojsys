import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { languageLabel } from "@/lib/languages";
import { casesLabel, pointsLabel } from "@/lib/scoring";
import { formatRef, parseRef } from "@/lib/submission-ref";
import { getSubmissionForViewer } from "@/lib/submissions";
import { isFinal } from "@/lib/verdicts";
import { Narrow } from "../../narrow";
import { VerdictBadge } from "../../verdict-badge";
import { AutoRefresh } from "../auto-refresh";
import { allowedHere, enforceExamLock } from "@/lib/exam";

const dateTimeFormat = new Intl.DateTimeFormat("zh-TW", {
  dateStyle: "medium",
  timeStyle: "medium",
  hourCycle: "h23",
  timeZone: "Asia/Taipei",
});

export default function SubmissionPage(props: PageProps<"/submissions/[ref]">) {
  return (
    <Narrow>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Submission params={props.params} />
      </Suspense>
    </Narrow>
  );
}

async function Submission({ params }: { params: Promise<{ ref: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/");

  const ref = parseRef((await params).ref);
  if (!ref) notFound();
  // Someone else's submission looks exactly like a missing one (staff excepted).
  const s = await getSubmissionForViewer(user, ref);
  if (!s) notFound();
  // During an exam: only the exam's submissions, and only from where it may be taken
  // (src/lib/exam.ts). The exam's page says why.
  const lock = await enforceExamLock(user.id, { assignmentId: s.assignmentId });
  if (lock && s.assignmentId !== null && !allowedHere(lock, s.assignmentId)) redirect(lock.home);

  const done = isFinal(s.verdict);
  const passed = s.results.filter((r) => r.verdict === "AC").length;

  return (
    <div className="flex flex-col gap-6">
      <AutoRefresh active={!done} />
      <Link href="/submissions" className="self-start text-sm text-zinc-500 hover:underline">
        ← 我的提交
      </Link>

      <header className="flex flex-col gap-3">
        <p className="text-sm text-zinc-500">
          提交 <span className="font-mono">{formatRef(s.ref)}</span>
          {s.userId !== user.id && <> · {s.account}</>}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <VerdictBadge verdict={s.verdict} size="lg" />
          {pointsLabel(s) && <span className="text-2xl font-semibold tabular-nums">{pointsLabel(s)}</span>}
          {casesLabel(s) && <span className="text-sm text-zinc-500 tabular-nums">{casesLabel(s)}</span>}
          {!done && <span className="text-sm text-info">Judge 中，頁面會自動更新…</span>}
          {done && s.hidden && <span className="text-sm text-zinc-500">分數與每筆測資的結果於成績公布後顯示</span>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-zinc-500">題目</dt>
          <dd>
            <Link
              href={`/problems/${s.problemId}${s.assignmentId ? `?a=${s.assignmentId}` : ""}`}
              className="underline underline-offset-4"
            >
              {s.problemTitle}
            </Link>
          </dd>
          <dt className="text-zinc-500">作業</dt>
          <dd>
            {s.assignmentId && s.courseId ? (
              <Link href={`/courses/${s.courseId}/assignments/${s.assignmentId}`} className="underline underline-offset-4">
                {s.assignmentTitle}
              </Link>
            ) : (
              "練習（不計分）"
            )}
          </dd>
          <dt className="text-zinc-500">語言</dt>
          <dd>{languageLabel(s.language)}</dd>
          <dt className="text-zinc-500">提交時間</dt>
          <dd className="tabular-nums">{dateTimeFormat.format(s.createdAt)}</dd>
          {s.timeMs !== null && (
            <>
              <dt className="text-zinc-500">最長時間／最大記憶體</dt>
              <dd className="tabular-nums">
                {s.timeMs} ms · {(s.memoryKb! / 1024).toFixed(1)} MB
              </dd>
            </>
          )}
        </dl>
      </header>

      {s.message && (
        <section className="flex flex-col gap-2">
          <h2 className="font-medium">{s.verdict === "CE" ? "編譯訊息" : "訊息"}</h2>
          <pre className="max-h-80 overflow-auto rounded-md bg-zinc-100 p-3 font-mono text-xs whitespace-pre-wrap dark:bg-zinc-900">
            {s.message}
          </pre>
        </section>
      )}

      {s.results.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-medium">
            測資結果 <span className="text-sm font-normal text-zinc-500">（通過 {passed}／{s.results.length}）</span>
          </h2>
          <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-2 font-medium">#</th>
                  <th className="px-4 py-2 font-medium">結果</th>
                  <th className="px-4 py-2 text-right font-medium">時間</th>
                  <th className="px-4 py-2 text-right font-medium">記憶體</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {s.results.map((r) => (
                  <tr key={r.position}>
                    <td className="px-4 py-2 tabular-nums">
                      {r.position}
                      {r.isSample && <span className="ml-2 text-xs text-info">範例</span>}
                    </td>
                    <td className="px-4 py-2">
                      <VerdictBadge verdict={r.verdict} />
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.timeMs} ms</td>
                    <td className="px-4 py-2 text-right tabular-nums">{(r.memoryKb / 1024).toFixed(1)} MB</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-medium">程式碼</h2>
        <pre className="max-h-[32rem] overflow-auto rounded-md border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-900">
          {s.code}
        </pre>
      </section>
    </div>
  );
}
