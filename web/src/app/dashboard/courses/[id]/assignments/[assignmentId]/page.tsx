import Link from "next/link";
import { Suspense } from "react";
import { and, asc, count, countDistinct, eq, isNull, not, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignmentProblems, problems, submissions, testcases } from "@/db/schema";
import { PurgeButton } from "@/components/purge-button";
import { isTeacher } from "@/lib/auth";
import { keptSubmitterCounts } from "@/lib/deletion";
import { AssignmentDelete } from "../assignment-delete";
import { addAssignmentProblem, removeAssignmentProblem, updateAssignment, updateProblemScore } from "../actions";
import { kindLabels, problemLabel, toTaipeiInput } from "@/lib/assignments";
import { AssignmentHeader } from "./assignment-header";
import { loadAssignment } from "./data";
import { AddProblemForm } from "./add-problem-form";
import { EditAssignmentForm } from "./edit-assignment-form";
import { ScoreInput } from "./score-input";
import { currentNetwork, heldBackSql } from "@/lib/exam";
import { languageNames } from "@/lib/languages";
import { problemLanguageListSql } from "@/lib/problem-languages";

// Cases with an answer: the only ones students are judged on. With none, every
// submission ends up with 0 points.
const judgeableCases = sql<number>`(SELECT count(*)::int FROM ${testcases} WHERE ${testcases.problemId} = ${problems.id} AND ${testcases.output} IS NOT NULL)`;

export default function AssignmentPage(
  props: PageProps<"/dashboard/courses/[id]/assignments/[assignmentId]">,
) {
  return (
    // params and the session are request-time data, so everything streams in.
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <Assignment params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Assignment({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; assignmentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const data = await loadAssignment(params);
  // Just made by the form on the course's list (createAssignment).
  const created = (await searchParams).created === "1";
  const { assignment: a, course } = data;

  const items = await db
    .select({
      problemId: problems.id,
      title: problems.title,
      timeLimitMs: problems.timeLimitMs,
      memoryLimitKb: problems.memoryLimitKb,
      score: assignmentProblems.score,
      judgeable: judgeableCases,
      can: problemLanguageListSql,
    })
    .from(assignmentProblems)
    .innerJoin(problems, eq(assignmentProblems.problemId, problems.id))
    .where(eq(assignmentProblems.assignmentId, a.id))
    .orderBy(asc(assignmentProblems.position), asc(assignmentProblems.problemId));

  // Per problem: submissions (practice and checks have no assignment) and who sent them.
  const perProblem = await db
    .select({ problemId: submissions.problemId, n: count(), students: countDistinct(submissions.userId) })
    .from(submissions)
    .where(and(eq(submissions.assignmentId, a.id), isNull(submissions.checkRevision)))
    .groupBy(submissions.problemId);
  const submitted = new Map(perProblem.map((r) => [r.problemId, r.n]));
  const submitters = new Map(perProblem.map((r) => [r.problemId, r.students]));
  const teacher = isTeacher(data.user);

  const options = await db
    .select({ id: problems.id, title: problems.title, judgeable: judgeableCases, can: problemLanguageListSql })
    .from(problems)
    .where(
      and(
        items.length ? notInArray(problems.id, items.map((i) => i.problemId)) : undefined,
        // Not those held back from this TA: an exam not yet started in a course they take.
        teacher ? undefined : not(heldBackSql(data.user.id)),
      ),
    )
    .orderBy(asc(problems.id));

  const totalScore = items.reduce((sum, i) => sum + i.score, 0);
  // Some language both the problem and the assignment allow.
  const usable = (can: string[]) => can.some((l) => (a.languages as string[]).includes(l));

  return (
    <div className="flex flex-col gap-6">
      <AssignmentHeader data={data} tab="settings" />

      {created && items.length === 0 && (
        <p
          role="status"
          className="rounded-md border border-success-line bg-success-soft p-3 text-sm text-success-strong"
        >
          已建立{kindLabels[a.kind]}。下一步：在下方「題目」加入題目
          {a.kind === "exam" ? "，並在考試開始前確認每一題都有可 Judge 的測資" : ""}。
        </p>
      )}

      {a.description && (
        // Raw Markdown for now; rendered on the student-facing page later.
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-zinc-200 bg-zinc-50 p-3 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          {a.description}
        </pre>
      )}

      <EditAssignmentForm
        action={updateAssignment.bind(null, course.id, a.id)}
        version={a.updatedAt.toISOString()}
        hasSubmissions={submitted.size > 0}
        myNetwork={await currentNetwork()}
        released={a.resultsReleasedAt !== null && !data.releaseScheduled}
        values={{
          kind: a.kind,
          scoring: a.scoring,
          languages: a.languages,
          allowedIps: a.allowedIps,
          autoRelease: data.releaseScheduled,
          title: a.title,
          description: a.description,
          startsAt: toTaipeiInput(a.startsAt),
          endsAt: toTaipeiInput(a.endsAt),
        }}
      />

      <section className="flex flex-col gap-4 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="font-medium">
            題目 <span className="text-sm font-normal text-zinc-500">（{items.length} 題，共 {totalScore} 分）</span>
          </h3>
          <Link href="/dashboard/problems" className="text-sm text-zinc-500 underline-offset-4 hover:underline">
            前往題庫
          </Link>
        </div>

        {items.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">尚未加入題目。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-zinc-500">
                <tr>
                  <th className="w-12 py-1 pr-4 font-medium">題號</th>
                  <th className="py-1 pr-4 font-medium">題目</th>
                  <th className="py-1 pr-4 font-medium">限制</th>
                  <th className="py-1 pr-4 text-right font-medium">配分</th>
                  <th className="py-1" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                {items.map((p, i) => (
                  <tr key={p.problemId}>
                    <td className="py-2 pr-4 font-semibold">{problemLabel(i)}</td>
                    <td className="py-2 pr-4">
                      <span className="tabular-nums text-zinc-500">#{p.problemId}</span>{" "}
                      <Link href={`/problems/${p.problemId}`} className="underline-offset-4 hover:underline">
                        {p.title}
                      </Link>
                      {p.judgeable === 0 && (
                        <Link
                          href={`/dashboard/problems/${p.problemId}`}
                          className="ml-2 rounded-full bg-warning-soft px-2 py-0.5 text-xs text-warning-strong hover:underline"
                        >
                          沒有可 Judge 的測資，提交都會是 0 分
                        </Link>
                      )}
                      {!usable(p.can) && (
                        <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 text-xs text-danger-strong">
                          只能用 {languageNames(p.can)}，不在本作業的可用語言中：學生無法提交
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-4 tabular-nums text-zinc-500">
                      {p.timeLimitMs} ms · {p.memoryLimitKb / 1024} MB
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">
                      <ScoreInput
                        key={p.score}
                        score={p.score}
                        label={`${problemLabel(i)} 題的配分`}
                        action={updateProblemScore.bind(null, a.id, p.problemId, p.score)}
                      />
                    </td>
                    <td className="py-2 text-right">
                      <PurgeButton
                        action={removeAssignmentProblem.bind(null, a.id, p.problemId)}
                        label="移除"
                        title={`從${kindLabels[a.kind]}移除 ${problemLabel(i)} 題「${p.title}」？（題目留在題庫）`}
                        blocked={!teacher && submitted.has(p.problemId) && `${submitted.get(p.problemId)} 筆提交，只有老師可以移除`}
                        consequences={[
                          ...(submitted.has(p.problemId)
                            ? [`${submitters.get(p.problemId)} 位學生在這題的 ${submitted.get(p.problemId)} 筆提交紀錄與成績`]
                            : []),
                          `這題的配分 ${p.score} 分：總分從 ${totalScore} 變成 ${totalScore - p.score} 分${items.length > i + 1 ? "，後面的題號往前移" : ""}`,
                        ]}
                        confirmName={submitted.has(p.problemId) ? `#${p.problemId}` : undefined}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          {options.length > 0 ? (
            <AddProblemForm
              action={addAssignmentProblem.bind(null, a.id)}
              options={options.map((o) => ({ ...o, only: usable(o.can) ? null : languageNames(o.can) }))}
            />
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              題庫中沒有其他可加入的題目，請先到
              <Link href="/dashboard/problems" className="font-medium underline underline-offset-4">
                題目管理
              </Link>
              新增。
            </p>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-2 rounded-xl border border-danger-line p-5">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {teacher
            ? `刪除這份${kindLabels[a.kind]}會連同所有提交紀錄與成績一併刪除，無法復原。`
            : `還沒有人提交時才能刪除這份${kindLabels[a.kind]}；有提交之後只有老師可以刪除。`}
        </p>
        <div>
          <AssignmentDelete
            courseId={course.id}
            assignment={{ id: a.id, title: a.title, kind: a.kind, status: data.status }}
            submissions={[...submitted.values()].reduce((sum, n) => sum + n, 0)}
            students={(await keptSubmitterCounts(submissions.assignmentId, [a.id])).get(a.id) ?? 0}
            problems={items.length}
            teacher={teacher}
            leave
          />
        </div>
      </section>
    </div>
  );
}
