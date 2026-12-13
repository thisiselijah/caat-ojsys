import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { dateTimeFormat } from "@/lib/assignments";
import { examStartsIn, getCourseForViewer } from "@/lib/student";
import { RefreshAtExamStart } from "@/app/(app)/refresh-at-exam-start";
import { semesterLabels } from "@/app/dashboard/courses/constants";
import { KindBadge, StatusBadge } from "../../assignment-badges";
import { Narrow } from "../../narrow";
import { enforceExamLock } from "@/lib/exam";

export default function CoursePage(props: PageProps<"/courses/[courseId]">) {
  return (
    <Narrow>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Course params={props.params} />
      </Suspense>
    </Narrow>
  );
}

async function Course({ params }: { params: Promise<{ courseId: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  // During an exam a student stays in it (src/lib/exam.ts).
  await enforceExamLock(user.id, "elsewhere");

  const courseId = Number((await params).courseId);
  if (!Number.isInteger(courseId) || courseId <= 0) notFound();
  // Non-members get the same 404 as a missing course.
  const course = await getCourseForViewer(user, courseId);
  if (!course) notFound();

  return (
    <div className="flex flex-col gap-6">
      <RefreshAtExamStart msUntil={examStartsIn(course.assignments)} />
      <header className="flex flex-col gap-1">
        <p className="text-sm text-zinc-500">
          {course.year} 學年度 {semesterLabels[course.semester]}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{course.nameZh}</h1>
        <p className="text-zinc-500">{course.nameEn}</p>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">
          作業與考試 <span className="text-sm font-normal text-zinc-500">（{course.assignments.length}）</span>
        </h2>
        {course.assignments.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700">
            這門課還沒有作業或考試。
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
                  <th className="px-4 py-2 text-right font-medium whitespace-nowrap">題數／總分</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {course.assignments.map((a) => (
                  <tr key={a.id} className="align-top">
                    <td className="px-4 py-3">
                      <KindBadge kind={a.kind} />
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/courses/${course.id}/assignments/${a.id}`}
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
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {/* Problem count is fine to show early; the problems themselves stay hidden. */}
                      {a.problemCount} 題／{a.totalScore} 分
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
