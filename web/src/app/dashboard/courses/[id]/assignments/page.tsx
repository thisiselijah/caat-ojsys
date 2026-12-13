import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { asc, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignmentProblems, assignments, courses, submissions } from "@/db/schema";
import { isTeacher, requireCourseManager } from "@/lib/auth";
import { keptSubmissionCounts, keptSubmitterCounts } from "@/lib/deletion";
import { AssignmentDelete } from "./assignment-delete";
import { semesterLabels } from "../../constants";
import { createAssignment } from "./actions";
import {
  EXAM_DEFAULT_MINUTES,
  dateTimeFormat,
  kindLabels,
  statusLabels,
  toTaipeiInput,
} from "@/lib/assignments";
import type { AssignmentKind } from "@/db/schema";
import type { Schedule } from "./assignment-fields";
import { CreateAssignmentForm } from "./create-assignment-form";
import { assignmentStatusSql } from "@/lib/assignment-status";
import { currentNetwork } from "@/lib/exam";

export default function CourseAssignmentsPage(props: PageProps<"/dashboard/courses/[id]/assignments">) {
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/dashboard/courses"
        className="self-start text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        ← 返回課程列表
      </Link>
      {/* params and the session are request-time data, so they stream in. */}
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Assignments params={props.params} />
      </Suspense>
    </div>
  );
}

/**
 * Form defaults, starting at the next full hour (Taiwan time): homework is due 7
 * days later at 23:59, an exam lasts EXAM_DEFAULT_MINUTES.
 */
function defaultSchedule(): Record<AssignmentKind, Schedule> {
  const start = new Date();
  start.setUTCMinutes(60, 0, 0);
  const startsAt = toTaipeiInput(start);
  const endDay = toTaipeiInput(new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000)).slice(0, 10);
  return {
    homework: { startsAt, endsAt: `${endDay}T23:59` },
    exam: { startsAt, endsAt: toTaipeiInput(new Date(start.getTime() + EXAM_DEFAULT_MINUTES * 60 * 1000)) },
  };
}

async function Assignments({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) notFound();
  const teacher = isTeacher(await requireCourseManager(courseId));

  const [course] = await db.select().from(courses).where(eq(courses.id, courseId)).limit(1);
  if (!course) notFound();

  const list = await db
    .select({
      id: assignments.id,
      kind: assignments.kind,
      title: assignments.title,
      startsAt: assignments.startsAt,
      endsAt: assignments.endsAt,
      status: assignmentStatusSql,
      problemCount: count(assignmentProblems.problemId),
      totalScore: sql<number>`coalesce(sum(${assignmentProblems.score}), 0)::int`,
    })
    .from(assignments)
    .leftJoin(assignmentProblems, eq(assignmentProblems.assignmentId, assignments.id))
    .where(eq(assignments.courseId, courseId))
    .groupBy(assignments.id)
    .orderBy(asc(assignments.startsAt), asc(assignments.id));

  const kept = await keptSubmissionCounts(submissions.assignmentId, list.map((a) => a.id));
  const submitters = await keptSubmitterCounts(submissions.assignmentId, list.map((a) => a.id));
  const defaults = defaultSchedule();

  return (
    <>
      <header className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold tracking-tight">{course.nameZh}</h2>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {course.nameEn} · {course.year} 學年度 {semesterLabels[course.semester]}
        </p>
      </header>

      <section className="flex flex-col gap-3">
        <CreateAssignmentForm
          action={createAssignment.bind(null, course.id)}
          defaults={defaults}
          myNetwork={await currentNetwork()}
          startOpen={list.length === 0}
          heading={
            <h3 className="font-medium">
              作業與考試 <span className="text-sm font-normal text-zinc-500">（{list.length}）</span>
            </h3>
          }
        />
        {list.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
            尚無作業或考試。
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-2 font-medium">類型</th>
                  <th className="px-4 py-2 font-medium">名稱</th>
                  <th className="px-4 py-2 font-medium">開放時間</th>
                  <th className="px-4 py-2 font-medium">狀態</th>
                  <th className="px-4 py-2 text-right font-medium">題數／總分</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {list.map((a) => (
                  <tr key={a.id} className="align-top">
                    <td className="px-4 py-3">
                      <span
                        className={
                          "rounded-full px-2 py-0.5 text-xs font-medium " +
                          (a.kind === "exam"
                            ? "bg-warning-soft text-warning-strong"
                            : "bg-info-soft text-info-strong")
                        }
                      >
                        {kindLabels[a.kind]}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/dashboard/courses/${course.id}/assignments/${a.id}`}
                        className="font-medium underline-offset-4 hover:underline"
                      >
                        {a.title}
                      </Link>
                    </td>
                    <td className="px-4 py-3 tabular-nums text-zinc-600 dark:text-zinc-300">
                      {/* 「~」 after the start, so the start and end times line up on the left. */}
                      <div className="whitespace-nowrap">
                        {dateTimeFormat.format(a.startsAt)} <span className="text-zinc-400">~</span>
                      </div>
                      <div className="whitespace-nowrap">{dateTimeFormat.format(a.endsAt)}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${statusLabels[a.status].className}`}>
                        {statusLabels[a.status].label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {a.problemCount} 題／{a.totalScore} 分
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="flex flex-col items-end gap-1">
                        <Link
                          href={`/dashboard/courses/${course.id}/assignments/${a.id}`}
                          className="text-sm font-medium underline-offset-4 hover:underline"
                        >
                          編輯與題目 →
                        </Link>
                        <Link
                          href={`/dashboard/courses/${course.id}/assignments/${a.id}/grades`}
                          className="text-sm font-medium underline-offset-4 hover:underline"
                        >
                          成績 →
                        </Link>
                        <AssignmentDelete
                          courseId={course.id}
                          assignment={a}
                          submissions={kept.get(a.id) ?? 0}
                          students={submitters.get(a.id) ?? 0}
                          problems={a.problemCount}
                          teacher={teacher}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
