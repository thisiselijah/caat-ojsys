import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { examLock } from "@/lib/exam";
import { ExamCountdown } from "./exam-countdown";

/** On every page of a student in an exam: which one, and the time left. Render inside <Suspense>. */
export async function ExamBanner() {
  const user = await getCurrentUser();
  if (!user) return null;
  const lock = await examLock(user.id);
  if (!lock) return null;

  return (
    <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-amber-300 bg-amber-50 px-6 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
      <div className="flex min-w-0 flex-col">
        {lock.exams.map((e) => (
          <Link key={e.id} href={`/courses/${e.courseId}/assignments/${e.id}`} className="truncate font-medium hover:underline">
            考試中：{e.courseName} · {e.title}
          </Link>
        ))}
        <span className="text-xs text-amber-800/80 dark:text-amber-200/70">
          只能使用本場考試的題目；同一帳號在其他裝置登入時，這裡會被登出。
        </span>
      </div>
      <span className="flex items-center gap-2">
        剩餘 <ExamCountdown msLeft={lock.exams[0].msLeft} />
      </span>
    </div>
  );
}
