"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { logout } from "@/app/actions/auth";
import { footerHeightClass } from "@/components/footer";
import { ThemeToggle } from "@/components/theme-toggle";
import { clearDrafts } from "@/lib/draft-key";
import { releaseIdleLogoutHold } from "@/lib/exam-hold";
import type { AssignmentKind, CourseRole } from "@/db/schema";
import type { AssignmentStatus } from "@/lib/assignments";

type SidebarCourse = {
  id: number;
  name: string;
  term: string;
  role: CourseRole | null; // null: a teacher, not a member
  assignments: { id: number; title: string; kind: AssignmentKind; status: AssignmentStatus }[];
};

const statusDot: Record<AssignmentStatus, { className: string; label: string }> = {
  open: { className: "bg-success-solid", label: "進行中" },
  upcoming: { className: "border border-zinc-400 bg-transparent", label: "未開始" },
  ended: { className: "bg-zinc-300 dark:bg-zinc-600", label: "已結束" },
};

const roleBadge: Partial<Record<CourseRole, string>> = { ta: "助教", teacher: "教師" };

/**
 * Collapsible sidebar. Desktop (md+): sits beside the content and collapses
 * to a narrow rail. Mobile: hidden behind a menu button and slides over the
 * content when opened.
 */
export function SidebarShell({
  account,
  identityLabel,
  staff,
  allCourses,
  courses,
  exam = false,
}: {
  account: string;
  identityLabel: string;
  staff: boolean;
  allCourses: boolean;
  courses: SidebarCourse[];
  /** During an exam: only the exam is listed, and nothing that leads away from it. */
  exam?: boolean;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false); // desktop
  const [mobileOpen, setMobileOpen] = useState(false); // mobile

  const toggle = () => {
    if (window.matchMedia("(min-width: 768px)").matches) setCollapsed((c) => !c);
    else setMobileOpen((o) => !o);
  };
  const closeMobile = () => setMobileOpen(false);

  const link = (href: string, children: ReactNode, opts: { exact?: boolean; className?: string } = {}) => {
    const active = opts.exact ? pathname === href : pathname === href || pathname.startsWith(href + "/");
    return (
      <Link
        href={href}
        onClick={closeMobile}
        aria-current={active ? "page" : undefined}
        className={
          "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm " +
          (active
            ? "bg-zinc-200 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
            : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100") +
          (opts.className ? ` ${opts.className}` : "")
        }
      >
        {children}
      </Link>
    );
  };

  const toggleButton = (
    <button
      type="button"
      onClick={toggle}
      aria-label="切換側邊欄"
      className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
    >
      <svg aria-hidden viewBox="0 0 20 20" fill="currentColor" className="size-5">
        <path
          fillRule="evenodd"
          d="M2 4.75A.75.75 0 0 1 2.75 4h14.5a.75.75 0 0 1 0 1.5H2.75A.75.75 0 0 1 2 4.75Zm0 5.25a.75.75 0 0 1 .75-.75h14.5a.75.75 0 0 1 0 1.5H2.75A.75.75 0 0 1 2 10Zm.75 4.5a.75.75 0 0 0 0 1.5h14.5a.75.75 0 0 0 0-1.5H2.75Z"
          clipRule="evenodd"
        />
      </svg>
    </button>
  );

  return (
    <>
      {/* Mobile: floating menu button while the sidebar is hidden. */}
      {!mobileOpen && (
        <div className="fixed top-3 left-3 z-30 rounded-md border border-zinc-200 bg-background shadow-sm md:hidden dark:border-zinc-800 dark:bg-zinc-950">
          {toggleButton}
        </div>
      )}
      {mobileOpen && (
        <div aria-hidden onClick={closeMobile} className="fixed inset-0 z-30 bg-black/30 md:hidden" />
      )}

      <aside
        className={
          "z-40 flex h-screen shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 " +
          // Mobile: off-canvas drawer.
          "fixed inset-y-0 left-0 w-72 transition-transform md:sticky md:top-0 md:translate-x-0 md:transition-[width] " +
          (mobileOpen ? "translate-x-0 " : "-translate-x-full ") +
          (collapsed ? "md:w-14" : "md:w-72")
        }
      >
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-zinc-200 px-3 dark:border-zinc-800">
          {toggleButton}
          <Link
            href="/courses"
            onClick={closeMobile}
            className={"font-semibold tracking-tight " + (collapsed ? "md:hidden" : "")}
          >
            CAAT OJ
          </Link>
        </div>

        <nav
          aria-label="側邊欄"
          className={"min-h-0 flex-1 overflow-y-auto p-3 " + (collapsed ? "md:hidden" : "")}
        >
          {!exam && link("/courses", "總覽", { exact: true })}

          <p className="mt-5 mb-1 px-2 text-xs font-medium text-zinc-400">
            {exam ? "考試中" : allCourses ? "所有課程" : "我的課程"}
          </p>
          {courses.length === 0 ? (
            <p className="px-2 text-sm text-zinc-500">{allCourses ? "還沒有任何課程" : "尚未加入任何課程"}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {courses.map((c) => (
                <li key={c.id}>
                  {/* Teachers get every course ever: only the newest term starts unfolded. */}
                  <details open={!allCourses || c.term === courses[0].term} className="group">
                    <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 [&::-webkit-details-marker]:hidden">
                      <svg
                        aria-hidden
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        className="size-3.5 shrink-0 text-zinc-400 transition-transform group-open:rotate-90"
                      >
                        <path
                          fillRule="evenodd"
                          d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.17 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z"
                          clipRule="evenodd"
                        />
                      </svg>
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      {c.role && roleBadge[c.role] && (
                        <span className="shrink-0 rounded bg-warning-soft px-1 text-[10px] text-warning-strong">
                          {roleBadge[c.role]}
                        </span>
                      )}
                    </summary>
                    <ul className="mt-0.5 ml-3.5 flex flex-col gap-0.5 border-l border-zinc-200 pl-2 dark:border-zinc-800">
                      <li>{link(`/courses/${c.id}`, <span className="text-xs">課程首頁</span>, { exact: true })}</li>
                      {c.assignments.map((a) => (
                        <li key={a.id}>
                          {link(
                            `/courses/${c.id}/assignments/${a.id}`,
                            <>
                              <span
                                title={statusDot[a.status].label}
                                className={`size-2 shrink-0 rounded-full ${statusDot[a.status].className}`}
                              />
                              <span className="sr-only">{statusDot[a.status].label}</span>
                              <span className="min-w-0 flex-1 truncate">{a.title}</span>
                              {a.kind === "exam" && (
                                <span className="shrink-0 text-[10px] text-warning">考試</span>
                              )}
                            </>,
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ))}
            </ul>
          )}

          <p className="mt-5 mb-1 px-2 text-xs font-medium text-zinc-400">其他</p>
          {link("/submissions", exam ? "考試的提交" : "我的提交")}
          {!exam && link("/problems", "所有題目")}
          {staff && !exam && link("/dashboard", "管理後台")}
          {link("/password", "修改密碼")}
        </nav>

        <div
          className={
            `${footerHeightClass} flex shrink-0 items-center gap-2 border-t border-zinc-200 px-3 text-sm dark:border-zinc-800 ` +
            (collapsed ? "md:hidden" : "")
          }
        >
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{account}</p>
            <p className="text-xs text-zinc-500">{identityLabel}</p>
          </div>
          <ThemeToggle />
          {/* Drafts go at logout (src/lib/draft-key.ts); the login screen clears them too. */}
          <form
            action={logout}
            onSubmit={() => {
              clearDrafts();
              releaseIdleLogoutHold();
            }}
          >
            <button
              type="submit"
              className="rounded-md px-2 py-1 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              登出
            </button>
          </form>
        </div>
      </aside>
    </>
  );
}
