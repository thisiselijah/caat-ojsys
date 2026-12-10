import Link from "next/link";
import { dateTimeFormat, kindLabels, statusLabels } from "@/lib/assignments";
import { semesterLabels } from "../../../constants";
import type { LoadedAssignment } from "./data";

const tabs = [
  { key: "settings", label: "設定與題目", path: "" },
  { key: "grades", label: "成績", path: "/grades" },
  { key: "submissions", label: "提交紀錄", path: "/submissions" },
] as const;

export type AssignmentTab = (typeof tabs)[number]["key"];

/** Back link, title and the tabs shared by the assignment's dashboard pages. */
export function AssignmentHeader({ data, tab }: { data: LoadedAssignment; tab: AssignmentTab }) {
  const { assignment: a, course, status } = data;
  const base = `/dashboard/courses/${course.id}/assignments/${a.id}`;
  return (
    <>
      <Link
        href={`/dashboard/courses/${course.id}/assignments`}
        className="self-start text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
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
      </header>

      <nav aria-label="作業頁面" className="flex gap-1 border-b border-zinc-200 dark:border-zinc-800">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={base + t.path}
            aria-current={t.key === tab ? "page" : undefined}
            className={
              "-mb-px border-b-2 px-3 py-2 text-sm " +
              (t.key === tab
                ? "border-zinc-900 font-medium text-zinc-900 dark:border-zinc-100 dark:text-zinc-100"
                : "border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100")
            }
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
