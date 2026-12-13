import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser, isTeacher } from "@/lib/auth";
import { dateTimeFormat } from "@/lib/assignments";
import { examStartsIn, getListedCourses } from "@/lib/student";
import { RefreshAtExamStart } from "@/app/(app)/refresh-at-exam-start";
import { roleLabels, semesterLabels } from "@/app/dashboard/courses/constants";
import { getVisibleAnnouncements } from "@/lib/announcements";
import { AnnouncementBoard } from "../announcement-board";
import { KindBadge, StatusBadge } from "../assignment-badges";
import { Narrow } from "../narrow";
import { enforceExamLock } from "@/lib/exam";

export const metadata: Metadata = { title: "總覽 | CAAT OJ" };

export default function OverviewPage() {
  return (
    <Narrow>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Overview />
      </Suspense>
    </Narrow>
  );
}

/**
 * The announcements, what's due, what's coming and the courses: where students land
 * after logging in, and 課程 in the TUI menu. Teachers get this for every course.
 */
async function Overview() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  // During an exam a student stays in it (src/lib/exam.ts).
  await enforceExamLock(user.id, "elsewhere");

  const teacher = isTeacher(user);
  const [courses, announcements] = await Promise.all([getListedCourses(user), getVisibleAnnouncements()]);
  const all = courses.flatMap((c) => c.assignments.map((a) => ({ ...a, courseName: c.nameZh })));
  const open = all.filter((a) => a.status === "open").sort((a, b) => +a.endsAt - +b.endsAt);
  const upcoming = all.filter((a) => a.status === "upcoming").sort((a, b) => +a.startsAt - +b.startsAt);

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-2xl font-semibold tracking-tight">總覽</h1>
      <RefreshAtExamStart msUntil={examStartsIn(upcoming)} />

      <AnnouncementBoard list={announcements} />

      <Section title="進行中" empty="目前沒有進行中的作業或考試。">
        {open.map((a) => (
          <AssignmentRow key={a.id} a={a} time={`截止 ${dateTimeFormat.format(a.endsAt)}`} />
        ))}
      </Section>

      <Section title="即將開始" empty="沒有即將開始的作業或考試。">
        {upcoming.map((a) => (
          <AssignmentRow key={a.id} a={a} time={`開始 ${dateTimeFormat.format(a.startsAt)}`} />
        ))}
      </Section>

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">{teacher ? "所有課程" : "我的課程"}</h2>
        {courses.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700">
            {teacher ? "還沒有任何課程，請到管理後台的課程管理建立。" : "尚未加入任何課程。請向授課教師索取課程邀請連結。"}
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {courses.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/courses/${c.id}`}
                  className="flex h-full flex-col gap-1 rounded-xl border border-zinc-200 p-4 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600"
                >
                  <span className="font-medium">
                    {c.nameZh}
                    {c.role && c.role !== "student" && <span className="ml-2 text-xs text-warning">{roleLabels[c.role]}</span>}
                  </span>
                  <span className="text-sm text-zinc-500">{c.nameEn}</span>
                  <span className="mt-1 text-xs text-zinc-400">
                    {c.year} 學年度 {semesterLabels[c.semester]} · {c.assignments.length} 份作業／考試
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Section({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-medium">
        {title} <span className="text-sm font-normal text-zinc-500">（{children.length}）</span>
      </h2>
      {children.length === 0 ? (
        <p className="text-sm text-zinc-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {children}
        </ul>
      )}
    </section>
  );
}

function AssignmentRow({
  a,
  time,
}: {
  a: { id: number; courseId: number; courseName: string; title: string; kind: "homework" | "exam"; status: "open" | "upcoming" | "ended" };
  time: string;
}) {
  return (
    <li>
      <Link
        href={`/courses/${a.courseId}/assignments/${a.id}`}
        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-900"
      >
        <KindBadge kind={a.kind} />
        <span className="font-medium">{a.title}</span>
        <span className="text-zinc-500">{a.courseName}</span>
        <span className="ml-auto flex items-center gap-2 tabular-nums text-zinc-500">
          {time}
          <StatusBadge status={a.status} />
        </span>
      </Link>
    </li>
  );
}
