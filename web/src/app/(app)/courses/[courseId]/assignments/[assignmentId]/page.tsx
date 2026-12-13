import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { canManageCourse, getCurrentUser } from "@/lib/auth";
import { allowedHere, enforceExamLock } from "@/lib/exam";
import { dateTimeFormat, problemLabel, scoringLabels } from "@/lib/assignments";
import { languageNames, sortLanguages } from "@/lib/languages";
import { examStartsIn, getAssignmentForViewer } from "@/lib/student";
import { RefreshAtExamStart } from "@/app/(app)/refresh-at-exam-start";
import { countedRule, formatPoints, myGrades } from "@/lib/grades";
import { Markdown } from "@/components/markdown";
import { KindBadge, StatusBadge } from "../../../../assignment-badges";
import { Narrow } from "../../../../narrow";

export default function AssignmentPage(props: PageProps<"/courses/[courseId]/assignments/[assignmentId]">) {
  return (
    <Narrow>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Assignment params={props.params} />
      </Suspense>
    </Narrow>
  );
}

async function Assignment({ params }: { params: Promise<{ courseId: string; assignmentId: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/");

  const { courseId: c, assignmentId: a } = await params;
  const courseId = Number(c);
  const assignmentId = Number(a);
  if (!Number.isInteger(courseId) || courseId <= 0 || !Number.isInteger(assignmentId) || assignmentId <= 0) {
    notFound();
  }

  // During an exam: this exam only, and only from where it may be taken (src/lib/exam.ts).
  const lock = await enforceExamLock(user.id, { assignmentId });
  const ipBlocked = lock !== null && !allowedHere(lock, assignmentId);

  const data = await getAssignmentForViewer(user, courseId, assignmentId);
  if (!data) notFound();
  const { course, assignment } = data;
  const problems = ipBlocked ? null : data.problems;
  const totalScore = problems?.reduce((sum, p) => sum + p.score, 0) ?? 0;
  // An exam's scores wait for the staff to release them.
  const scoresHidden = assignment.resultsHidden && !canManageCourse(user, course.id);
  // The viewer's last judged result per problem, scored as on the staff's grades page (src/lib/grades.ts).
  const graded = problems && !scoresHidden ? await myGrades(user.id, assignment, problems) : null;
  const tried = graded?.tried ?? new Set<number>();
  const earned = (p: { problemId: number }) => graded?.counted.get(p.problemId)?.points ?? 0;
  const myTotal = problems?.reduce((sum, p) => sum + earned(p), 0) ?? 0;
  const attempted = tried.size > 0;

  return (
    <div className="flex flex-col gap-6">
      <RefreshAtExamStart msUntil={examStartsIn([assignment])} />
      <Link href={`/courses/${course.id}`} className="self-start text-sm text-zinc-500 hover:underline">
        ← {course.nameZh}
      </Link>

      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <KindBadge kind={assignment.kind} />
          <h1 className="text-2xl font-semibold tracking-tight">{assignment.title}</h1>
          <StatusBadge status={assignment.status} />
        </div>
        <p className="text-sm tabular-nums text-zinc-600 dark:text-zinc-300">
          {dateTimeFormat.format(assignment.startsAt)} 至 {dateTimeFormat.format(assignment.endsAt)}
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          計分：<span className="font-medium">{scoringLabels[assignment.scoring].label}</span>
          <span className="text-zinc-500">（{scoringLabels[assignment.scoring].detail}）</span>
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          語言：<span className="font-medium">{languageNames(assignment.languages)}</span>
        </p>
      </header>

      {assignment.description && <Markdown>{assignment.description}</Markdown>}

      <section className="flex flex-col gap-3">
        {ipBlocked ? (
          <p role="alert" className="rounded-xl border border-danger-line bg-danger-soft p-6 text-center text-sm text-danger-strong">
            這場考試只能在指定的考場電腦作答。你目前的 IP：<span className="font-mono">{lock?.ip ?? "無法判斷"}</span>
            。請在考場作答，或告知監考人員。
          </p>
        ) : problems === null ? (
          <p className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700">
            尚未開始，題目將於 {dateTimeFormat.format(assignment.startsAt)} 開放。
          </p>
        ) : (
          <>
            <h2 className="font-medium">
              題目 <span className="text-sm font-normal text-zinc-500">（{problems.length} 題，共 {totalScore} 分）</span>
              {scoresHidden ? (
                <span className="ml-3 text-sm font-normal text-zinc-500">成績將於公布後顯示</span>
              ) : attempted && (
                <span className="ml-3 text-sm font-normal">
                  我的得分 <span className="font-semibold tabular-nums">{formatPoints(myTotal)}</span>／{totalScore}
                </span>
              )}
            </h2>
            {problems.length > 0 && (
              <p className="-mt-2 text-sm text-zinc-500 dark:text-zinc-400">
                {countedRule(assignment.kind) === "last"
                  ? "每題以最後一次提交計分。"
                  : "每題取得分最高的那次提交計分。"}
              </p>
            )}
            {problems.length === 0 ? (
              <p className="text-sm text-zinc-500">這份{assignment.kind === "exam" ? "考試" : "作業"}還沒有題目。</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
                <table className="w-full text-left text-sm">
                  <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                    <tr>
                      <th className="w-14 px-4 py-2 font-medium">題號</th>
                      <th className="px-4 py-2 font-medium">題目</th>
                      <th className="px-4 py-2 font-medium whitespace-nowrap">限制</th>
                      <th className="px-4 py-2 text-right font-medium">得分／配分</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                    {problems.map((p, i) => (
                      <tr key={p.problemId}>
                        <td className="px-4 py-3 font-semibold">{problemLabel(i)}</td>
                        <td className="px-4 py-3">
                          <Link href={`/problems/${p.problemId}?a=${assignment.id}`} className="font-medium underline-offset-4 hover:underline">
                            {p.title}
                          </Link>
                          {/* A problem that takes fewer languages than the assignment (a function problem). */}
                          {sortLanguages(assignment.languages).some((l) => !p.languages.includes(l)) && (
                            <span className="ml-2 text-xs text-zinc-500">只能用 {languageNames(p.languages.filter((l) => (assignment.languages as string[]).includes(l)))}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 tabular-nums whitespace-nowrap text-zinc-500">
                          {p.timeLimitMs} ms · {p.memoryLimitKb / 1024} MB
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                          {scoresHidden ? (
                            <span className="text-zinc-400">—</span>
                          ) : tried.has(p.problemId) ? (
                            <span className={p.score > 0 && earned(p) >= p.score ? "font-semibold text-success" : ""}>
                              {formatPoints(earned(p))}
                            </span>
                          ) : (
                            <span className="text-zinc-400">—</span>
                          )}
                          <span className="text-zinc-400">／{p.score}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
