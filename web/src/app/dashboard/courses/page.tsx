import Link from "next/link";
import { Suspense } from "react";
import { asc, count, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { assignments, courseMembers, courses, submissions } from "@/db/schema";
import { isTeacher, requireStaff } from "@/lib/auth";
import { isKept } from "@/lib/deletion";
import { PurgeButton } from "@/components/purge-button";
import { deleteCourse } from "./actions";
import { semesterLabels } from "./constants";
import { CreateCourseForm } from "./create-course-form";

export default function CoursesPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <Courses />
    </Suspense>
  );
}

/**
 * Current ROC academic year and semester in Taiwan time.
 * 上學期 runs Aug–Jan, 下學期 Feb–Jul; the academic year starts in August.
 */
function currentTerm(): { year: number; semester: 1 | 2 } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "numeric",
  }).formatToParts(new Date());
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);

  if (month >= 8) return { year: year - 1911, semester: 1 };
  if (month === 1) return { year: year - 1912, semester: 1 };
  return { year: year - 1912, semester: 2 };
}

async function Courses() {
  const me = await requireStaff(); // reads the session, so everything below is request-time
  const teacher = isTeacher(me);

  const list = await db
    .select()
    .from(courses)
    .where(teacher ? undefined : inArray(courses.id, me.taCourseIds))
    .orderBy(desc(courses.year), desc(courses.semester), asc(courses.nameZh));

  // Only counts here; member details live on /dashboard/courses/<id>/members.
  const courseIds = list.map((c) => c.id);
  const memberCounts = new Map(
    (courseIds.length
      ? await db
          .select({ courseId: courseMembers.courseId, n: count() })
          .from(courseMembers)
          .where(inArray(courseMembers.courseId, courseIds))
          .groupBy(courseMembers.courseId)
      : []
    ).map((r) => [r.courseId, r.n]),
  );

  const assignmentCounts = new Map(
    (courseIds.length
      ? await db
          .select({ courseId: assignments.courseId, n: count() })
          .from(assignments)
          .where(inArray(assignments.courseId, courseIds))
          .groupBy(assignments.courseId)
      : []
    ).map((r) => [r.courseId, r.n]),
  );

  const submissionCounts = new Map(
    (
      await db
        .select({ courseId: assignments.courseId, n: count() })
        .from(submissions)
        .innerJoin(assignments, eq(assignments.id, submissions.assignmentId))
        .where(isKept)
        .groupBy(assignments.courseId)
    ).map((r) => [r.courseId, r.n]),
  );

  const term = currentTerm();

  return (
    <div className="flex flex-col gap-6">
      {teacher && <CreateCourseForm defaultYear={term.year} defaultSemester={term.semester} />}

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">
          {teacher ? "所有課程" : "我擔任助教的課程"} <span className="text-sm font-normal text-zinc-500">（{list.length}）</span>
        </h2>
        {list.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
            尚無課程，用上方表單新增第一門課。
          </p>
        ) : (
          <div className="divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {list.map((c) => (
              <CourseItem
                key={c.id}
                course={c}
                memberCount={memberCounts.get(c.id) ?? 0}
                assignmentCount={assignmentCounts.get(c.id) ?? 0}
                canDelete={teacher}
                submissionCount={submissionCounts.get(c.id) ?? 0}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function CourseItem({
  course,
  memberCount,
  assignmentCount,
  submissionCount,
  canDelete,
}: {
  course: typeof courses.$inferSelect;
  memberCount: number;
  assignmentCount: number;
  submissionCount: number;
  canDelete: boolean;
}) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-4 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900 [&::-webkit-details-marker]:hidden">
        <svg
          aria-hidden
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-90"
        >
          <path
            fillRule="evenodd"
            d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.17 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z"
            clipRule="evenodd"
          />
        </svg>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{course.nameZh}</p>
          <p className="truncate text-sm text-zinc-500 dark:text-zinc-400">{course.nameEn}</p>
        </div>
        <span className="shrink-0 rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
          {course.year} {semesterLabels[course.semester]}
        </span>
        <span className="hidden w-16 shrink-0 text-right text-xs tabular-nums text-zinc-500 sm:block">
          {memberCount} 人
        </span>
      </summary>

      <div className="flex flex-col gap-4 border-t border-zinc-200 bg-zinc-50/50 px-4 py-4 pl-12 text-sm dark:border-zinc-800 dark:bg-zinc-900/40">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
          <dt className="text-zinc-500">中文名稱</dt>
          <dd>{course.nameZh}</dd>
          <dt className="text-zinc-500">英文名稱</dt>
          <dd>{course.nameEn}</dd>
          <dt className="text-zinc-500">開課學期</dt>
          <dd>
            {course.year} 學年度 {semesterLabels[course.semester]}
          </dd>
        </dl>

        {/* One grid for both rows: the counts line up in their own column. */}
        <div className="grid grid-cols-[auto_auto_1fr] items-baseline gap-x-1 gap-y-4">
          <h3 className="font-medium">作業與考試</h3>
          <span className="text-sm tabular-nums text-zinc-500">（{assignmentCount}）</span>
          <Link
            href={`/dashboard/courses/${course.id}/assignments`}
            className="justify-self-end font-medium underline underline-offset-4"
          >
            管理作業與考試 →
          </Link>

          <h3 className="font-medium">修課名單</h3>
          <span className="text-sm tabular-nums text-zinc-500">（{memberCount}）</span>
          <Link
            href={`/dashboard/courses/${course.id}/members`}
            className="justify-self-end font-medium underline underline-offset-4"
          >
            管理成員 →
          </Link>
        </div>

        {canDelete && (
          <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
            <PurgeButton
              action={deleteCourse.bind(null, course.id)}
              label="刪除課程"
              title={`刪除課程「${course.nameZh}」？`}
              consequences={[
                ...(submissionCount > 0 ? [`${submissionCount} 筆提交紀錄與它們的成績`] : []),
                `${assignmentCount} 份作業與考試（題目留在題庫）`,
                `修課名單（${memberCount} 人）與邀請；學生帳號保留`,
              ]}
              confirmName={submissionCount > 0 ? course.nameZh : undefined}
            />
          </div>
        )}
      </div>
    </details>
  );
}
