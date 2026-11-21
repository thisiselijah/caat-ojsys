import Link from "next/link";
import { Suspense } from "react";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { courseMembers, courses, users, type CourseRole } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import { DeleteButton } from "@/components/delete-button";
import { deleteCourse } from "./actions";
import { compareMembers, dateFormat, roleLabels, semesterLabels } from "./constants";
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

type Member = { userId: number; account: string; role: CourseRole; joinAt: Date };

async function Courses() {
  await requireStaff(); // reads the session, so everything below is request-time

  const list = await db
    .select()
    .from(courses)
    .orderBy(desc(courses.year), desc(courses.semester), asc(courses.nameZh));

  // All members of the listed courses in one query, grouped by course below.
  const memberRows = list.length
    ? await db
        .select({
          courseId: courseMembers.courseId,
          userId: users.id,
          account: users.account,
          role: courseMembers.role,
          joinAt: courseMembers.joinAt,
        })
        .from(courseMembers)
        .innerJoin(users, eq(courseMembers.userId, users.id))
        .where(inArray(courseMembers.courseId, list.map((c) => c.id)))
    : [];

  const membersByCourse = new Map<number, Member[]>();
  for (const { courseId, ...m } of memberRows) {
    const arr = membersByCourse.get(courseId) ?? [];
    arr.push(m);
    membersByCourse.set(courseId, arr);
  }
  for (const arr of membersByCourse.values()) arr.sort(compareMembers);

  const term = currentTerm();

  return (
    <div className="flex flex-col gap-6">
      <CreateCourseForm defaultYear={term.year} defaultSemester={term.semester} />

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">
          所有課程 <span className="text-sm font-normal text-zinc-500">（{list.length}）</span>
        </h2>
        {list.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
            尚無課程，用上方表單新增第一門課。
          </p>
        ) : (
          <div className="divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {list.map((c) => (
              <CourseItem key={c.id} course={c} members={membersByCourse.get(c.id) ?? []} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function CourseItem({
  course,
  members,
}: {
  course: typeof courses.$inferSelect;
  members: Member[];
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
          {members.length} 人
        </span>
      </summary>

      <div className="flex flex-col gap-4 border-t border-zinc-200 bg-zinc-50/50 px-4 py-4 pl-12 text-sm dark:border-zinc-800 dark:bg-zinc-900/40">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
          <dt className="text-zinc-500">課程 ID</dt>
          <dd className="tabular-nums">{course.id}</dd>
          <dt className="text-zinc-500">中文名稱</dt>
          <dd>{course.nameZh}</dd>
          <dt className="text-zinc-500">英文名稱</dt>
          <dd>{course.nameEn}</dd>
          <dt className="text-zinc-500">開課學期</dt>
          <dd>
            {course.year} 學年度 {semesterLabels[course.semester]}
          </dd>
        </dl>

        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-4">
            <h3 className="font-medium">修課名單（{members.length}）</h3>
            <Link
              href={`/dashboard/courses/${course.id}/members`}
              className="font-medium underline underline-offset-4"
            >
              管理成員 →
            </Link>
          </div>
          {members.length === 0 ? (
            <p className="text-zinc-500 dark:text-zinc-400">尚無成員。</p>
          ) : (
            <table className="w-full max-w-2xl text-left">
              <thead className="text-zinc-500">
                <tr>
                  <th className="py-1 pr-4 font-medium">帳號</th>
                  <th className="py-1 pr-4 font-medium">角色</th>
                  <th className="py-1 font-medium">加入日期</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.userId}>
                    <td className="py-1 pr-4">{m.account}</td>
                    <td className="py-1 pr-4">{roleLabels[m.role]}</td>
                    <td className="py-1 tabular-nums text-zinc-500">
                      {dateFormat.format(m.joinAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="border-t border-zinc-200 pt-3 dark:border-zinc-800">
          <DeleteButton
            action={deleteCourse.bind(null, course.id)}
            label="刪除課程"
            confirmText={`刪除「${course.nameZh}」及其修課名單？`}
          />
        </div>
      </div>
    </details>
  );
}
