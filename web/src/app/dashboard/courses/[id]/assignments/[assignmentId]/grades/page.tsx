import Link from "next/link";
import { Suspense } from "react";
import { AutoRefresh } from "@/app/(app)/submissions/auto-refresh";
import { dateTimeFormat, scoringLabels } from "@/lib/assignments";
import {
  assignmentGrades,
  countedRuleLabels,
  formatPoints,
  gradeStatistics,
  gradeStatusLabels,
  testcasePassRates,
  type GradeStatus,
} from "@/lib/grades";
import { formatRef } from "@/lib/submission-ref";
import { verdictInfo } from "@/lib/verdicts";
import { ActionButton } from "@/components/delete-button";
import { setResultsReleased } from "../../actions";
import { AssignmentHeader } from "../assignment-header";
import { loadAssignment } from "../data";

export default function GradesPage(props: PageProps<"/dashboard/courses/[id]/assignments/[assignmentId]/grades">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <Grades params={props.params} />
    </Suspense>
  );
}

const statusClass: Record<GradeStatus, string> = {
  ok: "text-zinc-600 dark:text-zinc-300",
  no_submission: "text-zinc-400",
  judging: "text-info",
  left_course: "text-warning",
};

const percent = (x: number) => `${Math.round(x * 100)}%`;
const th = "px-3 py-2 font-medium whitespace-nowrap";

async function Grades({ params }: { params: Promise<{ id: string; assignmentId: string }> }) {
  const data = await loadAssignment(params);
  const { assignment: a, course } = data;
  const grades = await assignmentGrades(course.id, a);
  const { problems, rows, maxScore } = grades;
  const stats = gradeStatistics(grades);
  const cases = await testcasePassRates(grades);
  const pending = rows.reduce((n, r) => n + r.pending, 0);
  const withErrors = rows.filter((r) => r.systemErrors > 0);
  const base = `/dashboard/courses/${course.id}/assignments/${a.id}`;
  const enrolled = rows.filter((r) => r.status !== "left_course").length;

  return (
    <div className="flex flex-col gap-6">
      <AssignmentHeader data={data} tab="grades" />
      <AutoRefresh active={pending > 0} ms={5000} />

      {a.kind === "exam" && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 px-4 py-3 text-sm dark:border-zinc-800">
          {a.resultsReleasedAt && data.releaseScheduled ? (
            <>
              <p>
                <span className="font-medium">截止時自動公布成績</span>
                <span className="text-zinc-500">（{dateTimeFormat.format(a.resultsReleasedAt)}）：在那之前學生只看得到「已 Judge」。</span>
              </p>
              <div className="flex flex-wrap gap-2">
                <ActionButton
                  key="release-now"
                  action={setResultsReleased.bind(null, a.id, true)}
                  label="現在公布"
                  confirmText={data.status === "open" ? "考試還在進行中，現在公布嗎？" : "學生將看到自己的結果與分數，確定公布？"}
                />
                <ActionButton
                  key="unschedule"
                  action={setResultsReleased.bind(null, a.id, false)}
                  label="不要自動公布"
                  confirmText="截止時將不會公布，要你之後手動公布，確定？"
                />
              </div>
            </>
          ) : a.resultsReleasedAt ? (
            <>
              <p>
                <span className="font-medium text-success">已公布成績</span>
                <span className="text-zinc-500">（{dateTimeFormat.format(a.resultsReleasedAt)}），學生看得到自己的結果與分數。</span>
              </p>
              <ActionButton
                key="hide"
                action={setResultsReleased.bind(null, a.id, false)}
                label="取消公布"
                confirmText="學生將再也看不到結果與分數，確定？"
              />
            </>
          ) : (
            <>
              <p>
                <span className="font-medium">尚未公布成績</span>
                <span className="text-zinc-500">：學生只看得到「已 Judge」，看不到結果、測資與分數。</span>
              </p>
              <ActionButton
                key="release"
                action={setResultsReleased.bind(null, a.id, true)}
                label="公布成績"
                confirmText={data.status === "open" ? "考試還在進行中，現在公布嗎？" : "學生將看到自己的結果與分數，確定公布？"}
              />
            </>
          )}
        </section>
      )}

      {problems.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
          這份{a.kind === "exam" ? "考試" : "作業"}還沒有題目。
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-prose text-sm text-zinc-500 dark:text-zinc-400">
              計分方式：<span className="font-medium text-zinc-700 dark:text-zinc-200">{scoringLabels[a.scoring].label}</span>（{scoringLabels[a.scoring].detail}）。{countedRuleLabels[grades.rule]}{a.kind === "exam" ? "（考試）" : "（作業）"}，編譯錯誤以 0 分計；系統錯誤和 Judge 中的提交不算。
              {pending > 0 && (
                <span className="text-info">還有 {pending} 筆 Judge 中，分數可能會變。</span>
              )}
            </p>
            <a
              href={`${base}/grades.csv`}
              download
              className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              下載 CSV
            </a>
          </div>

          <section className="flex flex-col gap-3">
            <h3 className="font-medium">
              成績表{" "}
              <span className="text-sm font-normal text-zinc-500">
                （修課 {enrolled} 人，已繳交 {stats?.submitted ?? 0} 人，滿分 {maxScore}）
              </span>
            </h3>
            {rows.length === 0 ? (
              <p className="text-sm text-zinc-500">這門課還沒有學生。</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
                <table className="w-full text-left text-sm">
                  <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                    <tr>
                      <th className={th}>學號</th>
                      {problems.map((p) => (
                        <th key={p.problemId} className={`${th} text-right`} title={p.title}>
                          {p.label}
                          <span className="font-normal text-zinc-400">／{p.score}</span>
                        </th>
                      ))}
                      <th className={`${th} text-right`}>總分</th>
                      <th className={`${th} text-right`}>測資</th>
                      <th className={th}>狀態</th>
                      <th className={`${th} text-right`}>提交</th>
                      <th className={th}>最後提交</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                    {rows.map((r) => (
                      <tr key={r.userId}>
                        <td className="px-3 py-2 font-medium tabular-nums">{r.account}</td>
                        {problems.map((p) => {
                          const b = r.counted.get(p.problemId);
                          return (
                            <td key={p.problemId} className="px-3 py-2 text-right tabular-nums">
                              {b ? (
                                <Link
                                  href={`/submissions/${b.ref}`}
                                  title={`${formatRef(b.ref)}：通過 ${b.passed}／${b.total} 筆測資`}
                                  className={
                                    "underline-offset-4 hover:underline " +
                                    (p.score > 0 && b.points >= p.score ? "font-semibold text-success" : "")
                                  }
                                >
                                  {formatPoints(b.points)}
                                </Link>
                              ) : (
                                <span className="text-zinc-400">—</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatPoints(r.points)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-zinc-500">
                          {r.passed}／{r.total}
                        </td>
                        <td className={`px-3 py-2 whitespace-nowrap ${statusClass[r.status]}`}>
                          {gradeStatusLabels[r.status]}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {r.submissions > 0 ? (
                            <Link
                              href={`${base}/submissions?student=${encodeURIComponent(r.account)}`}
                              className="underline-offset-4 hover:underline"
                            >
                              {r.submissions}
                            </Link>
                          ) : (
                            <span className="text-zinc-400">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2 tabular-nums whitespace-nowrap text-zinc-500">
                          {r.lastSubmittedAt ? dateTimeFormat.format(r.lastSubmittedAt) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {withErrors.length > 0 && (
            <section className="flex flex-col gap-2 rounded-xl border border-warning-line bg-warning-soft p-4 text-sm">
              <h3 className="font-medium">需要人工確認：有系統錯誤（SE）的提交</h3>
              <p className="text-zinc-600 dark:text-zinc-300">
                系統錯誤不是學生的問題，以 0 分計。確認 Judge 正常後，請通知學生重新提交。
              </p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1">
                {withErrors.map((r) => (
                  <li key={r.userId}>
                    <Link
                      href={`${base}/submissions?student=${encodeURIComponent(r.account)}&verdict=SE`}
                      className="tabular-nums underline underline-offset-4"
                    >
                      {r.account}
                    </Link>{" "}
                    <span className="text-zinc-500">（{r.systemErrors} 筆）</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {stats && (
            <section className="flex flex-col gap-4">
              <h3 className="font-medium">
                統計 <span className="text-sm font-normal text-zinc-500">（已繳交的 {stats.submitted} 人）</span>
              </h3>

              <dl className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                {[
                  ["平均", formatPoints(stats.mean)],
                  ["中位數", formatPoints(stats.median)],
                  ["標準差", formatPoints(stats.stdev)],
                  ["最高", formatPoints(stats.max)],
                  ["最低", formatPoints(stats.min)],
                  ["滿分人數", String(stats.full)],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
                    <dt className="text-xs text-zinc-500">{label}</dt>
                    <dd className="text-lg font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>

              <div className="grid gap-6 lg:grid-cols-2">
                <figure className="flex flex-col gap-2">
                  <figcaption className="text-sm font-medium">分數分布（占滿分的比例）</figcaption>
                  <ScoreDistribution buckets={stats.buckets} />
                </figure>

                <div className="flex flex-col gap-2">
                  <h4 className="text-sm font-medium">各題平均得分</h4>
                  <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                        <tr>
                          <th className={th}>題目</th>
                          <th className={`${th} text-right`}>平均</th>
                          <th className={`${th} text-right`}>配分</th>
                          <th className={`${th} text-right`}>得分率</th>
                          <th className={`${th} text-right`}>滿分人數</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                        {stats.perProblem.map((p) => (
                          <tr key={p.problemId}>
                            <td className="px-3 py-2">
                              <span className="font-semibold">{p.label}</span> {p.title}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">{formatPoints(p.average)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{p.score}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{p.rate === null ? "—" : percent(p.rate)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{p.full}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {cases.length > 0 && (
                <details className="rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
                    各測資通過率（由低到高，{cases.length} 筆）
                  </summary>
                  <p className="px-4 pb-2 text-sm text-zinc-500 dark:text-zinc-400">
                    只計算每位學生各題計分的那次提交，且要有成功編譯執行。通過率特別低時，先確認測資的答案是否正確。
                  </p>
                  <div className="max-h-96 overflow-auto border-t border-zinc-200 dark:border-zinc-800">
                    <table className="w-full text-left text-sm">
                      <thead className="sticky top-0 bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                        <tr>
                          <th className={th}>測資</th>
                          <th className={th}>種類</th>
                          <th className={`${th} text-right`}>通過率</th>
                          <th className={th}>最常見的失敗</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                        {cases.map((c) => (
                          <tr key={c.testcaseId}>
                            <td className="px-3 py-2 tabular-nums">
                              <Link
                                href={`/dashboard/problems/${c.problemId}`}
                                className="underline-offset-4 hover:underline"
                              >
                                {c.label} 第 {c.position} 筆
                              </Link>
                            </td>
                            <td className="px-3 py-2 text-zinc-500">{c.isSample ? "公開" : "隱藏"}</td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {percent(c.rate)} <span className="text-zinc-400">（{c.passed}／{c.runs}）</span>
                            </td>
                            <td className="px-3 py-2">
                              {c.commonFailure ? (
                                <>
                                  {c.commonFailure.verdict} {verdictInfo[c.commonFailure.verdict].label}
                                  <span className="text-zinc-400">（{c.commonFailure.n} 次）</span>
                                </>
                              ) : (
                                <span className="text-zinc-400">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

const bucketLabel = (i: number) => (i === 10 ? "100%" : `${i * 10}–${i * 10 + 9}%`);

/** One bar per 10% of the maximum score; every bar carries its count, so it doubles as the table. */
function ScoreDistribution({ buckets }: { buckets: number[] }) {
  const most = Math.max(...buckets, 1);
  return (
    <ol className="flex flex-col gap-1 text-sm">
      {buckets.map((n, i) => (
        <li key={i} className="grid grid-cols-[4.5rem_1fr_2rem] items-center gap-2" title={`${bucketLabel(i)}：${n} 人`}>
          <span className="text-right text-xs tabular-nums text-zinc-500">{bucketLabel(i)}</span>
          <span className="h-3">
            {n > 0 && (
              <span
                className="block h-full rounded-r bg-sky-600 dark:bg-sky-400"
                style={{ width: `${(n / most) * 100}%` }}
              />
            )}
          </span>
          <span className="tabular-nums text-zinc-600 dark:text-zinc-300">{n}</span>
        </li>
      ))}
    </ol>
  );
}
