import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { and, asc, count, eq, isNull, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { assignmentProblems, assignments, courses, problems, submissions } from "@/db/schema";
import { requireCourseManager } from "@/lib/auth";
import { DeleteButton } from "@/components/delete-button";
import { semesterLabels } from "../../../constants";
import { addAssignmentProblem, removeAssignmentProblem, updateAssignment, updateProblemScore } from "../actions";
import { dateTimeFormat, kindLabels, problemLabel, statusLabels, toTaipeiInput } from "@/lib/assignments";
import { assignmentStatusSql } from "@/lib/assignment-status";
import { AddProblemForm } from "./add-problem-form";
import { EditAssignmentForm } from "./edit-assignment-form";
import { ScoreInput } from "./score-input";

export default function AssignmentPage(
  props: PageProps<"/dashboard/courses/[id]/assignments/[assignmentId]">,
) {
  return (
    // params and the session are request-time data, so everything streams in.
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <Assignment params={props.params} />
    </Suspense>
  );
}

async function Assignment({ params }: { params: Promise<{ id: string; assignmentId: string }> }) {
  const { id, assignmentId: aid } = await params;
  const courseId = Number(id);
  const assignmentId = Number(aid);
  if (!Number.isInteger(courseId) || courseId <= 0) notFound();
  await requireCourseManager(courseId);
  if (!Number.isInteger(assignmentId) || assignmentId <= 0) notFound();

  // The assignment must belong to the course in the URL.
  const [row] = await db
    .select({
      assignment: assignments,
      status: assignmentStatusSql,
      course: courses,
    })
    .from(assignments)
    .innerJoin(courses, eq(assignments.courseId, courses.id))
    .where(and(eq(assignments.id, assignmentId), eq(assignments.courseId, courseId)))
    .limit(1);
  if (!row) notFound();
  const { assignment: a, course, status } = row;

  const items = await db
    .select({
      problemId: problems.id,
      title: problems.title,
      timeLimitMs: problems.timeLimitMs,
      memoryLimitKb: problems.memoryLimitKb,
      score: assignmentProblems.score,
    })
    .from(assignmentProblems)
    .innerJoin(problems, eq(assignmentProblems.problemId, problems.id))
    .where(eq(assignmentProblems.assignmentId, a.id))
    .orderBy(asc(assignmentProblems.position), asc(assignmentProblems.problemId));

  const submitted = new Map(
    (
      await db
        .select({ problemId: submissions.problemId, n: count() })
        .from(submissions)
        .where(and(eq(submissions.assignmentId, a.id), isNull(submissions.checkRevision)))
        .groupBy(submissions.problemId)
    ).map((r) => [r.problemId, r.n]),
  );

  const options = await db
    .select({ id: problems.id, title: problems.title })
    .from(problems)
    .where(items.length ? notInArray(problems.id, items.map((i) => i.problemId)) : undefined)
    .orderBy(asc(problems.id));

  const totalScore = items.reduce((sum, i) => sum + i.score, 0);
  const listHref = `/dashboard/courses/${course.id}/assignments`;

  return (
    <div className="flex flex-col gap-6">
      <Link href={listHref} className="self-start text-sm text-zinc-500 hover:underline dark:text-zinc-400">
        ← 返回{course.nameZh}的作業與考試
      </Link>

      <header className="flex flex-col gap-2">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {course.nameZh} · {course.year} 學年度 {semesterLabels[course.semester]}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium dark:bg-zinc-800">
            {kindLabels[a.kind]}
          </span>
          <h2 className="text-xl font-semibold tracking-tight">{a.title}</h2>
          <span className={`rounded-full px-2 py-0.5 text-xs ${statusLabels[status].className}`}>
            {statusLabels[status].label}
          </span>
        </div>
        <p className="text-sm tabular-nums text-zinc-600 dark:text-zinc-300">
          {dateTimeFormat.format(a.startsAt)} 至 {dateTimeFormat.format(a.endsAt)}
        </p>
        {a.description && (
          // Raw Markdown for now; rendered on the student-facing page later.
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-zinc-200 bg-zinc-50 p-3 text-sm dark:border-zinc-800 dark:bg-zinc-900">
            {a.description}
          </pre>
        )}
      </header>

      <EditAssignmentForm
        action={updateAssignment.bind(null, course.id, a.id)}
        version={a.updatedAt.toISOString()}
        hasSubmissions={submitted.size > 0}
        values={{
          kind: a.kind,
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
                      <DeleteButton
                        action={removeAssignmentProblem.bind(null, a.id, p.problemId)}
                        label="移除"
                        blocked={submitted.has(p.problemId) && `${submitted.get(p.problemId)} 筆提交，不能移除`}
                        confirmText="從此作業移除？（題庫中的題目不受影響）"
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
            <AddProblemForm action={addAssignmentProblem.bind(null, a.id)} options={options} />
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
    </div>
  );
}
