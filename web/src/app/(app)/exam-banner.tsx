import Link from "next/link";
import { unlessDatabaseDown } from "@/db/errors";
import { getCurrentUser } from "@/lib/auth";
import { examLock } from "@/lib/exam";
import { ExamCountdown } from "./exam-countdown";

/** On every page of a student in an exam: which one, and the time left. Render inside <Suspense>. */
export async function ExamBanner() {
  // Without the database there's nothing to show; the page below says why.
  const lock = await unlessDatabaseDown(async () => {
    const user = await getCurrentUser();
    return user ? examLock(user.id) : null;
  }, null);
  if (!lock) return null;

  return (
    <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-warning-line bg-warning-soft px-6 py-2 text-sm text-warning-strong">
      <div className="flex min-w-0 flex-col">
        {lock.exams.map((e) => (
          <Link key={e.id} href={`/courses/${e.courseId}/assignments/${e.id}`} className="truncate font-medium hover:underline">
            考試中：{e.courseName} · {e.title}
          </Link>
        ))}
      </div>
      <span className="flex items-center gap-2">
        剩餘 <ExamCountdown msLeft={lock.exams[0].msLeft} />
      </span>
    </div>
  );
}
