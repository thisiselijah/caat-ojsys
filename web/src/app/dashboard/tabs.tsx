"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useSelectedLayoutSegment } from "next/navigation";

const allTabs = [
  { segment: "accounts", label: "帳號管理", teacherOnly: true },
  { segment: "courses", label: "課程管理", teacherOnly: false },
  { segment: "problems", label: "題目管理", teacherOnly: false },
  { segment: "announcements", label: "系統公告", teacherOnly: true },
  { segment: "monitor", label: "系統監控", teacherOnly: true },
  { segment: "settings", label: "系統設定", teacherOnly: true },
] as const;

/** null: not known (yet), no tabs. */
type Access = "teacher" | "ta" | null;

/** Highlights the tab for the current URL. Render inside <Suspense> (it reads URL data). */
export function DashboardTabs({ access }: { access: Access }) {
  return <TabsView active={useSelectedLayoutSegment()} access={access} />;
}

/** The tab bar itself; without `access` it is empty, as in the static Suspense fallback. */
export function TabsView({ active, access }: { active: string | null; access: Access }) {
  const tabs = allTabs.filter((tab) => access === "teacher" || (access === "ta" && !tab.teacherOnly));
  const nav = useRef<HTMLElement>(null);
  // On a phone the current tab may be off to the side. Only the bar moves, not the page.
  useEffect(() => {
    const bar = nav.current;
    const tab = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !tab) return;
    const b = bar.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    if (t.left < b.left) bar.scrollLeft -= b.left - t.left;
    else if (t.right > b.right) bar.scrollLeft += t.right - b.right;
  }, [active, access]);

  return (
    <nav
      ref={nav}
      aria-label="管理後台"
      // The line is a shadow, so that the tabs can sit on it and still scroll sideways on a phone.
      className="flex min-h-[38px] gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-zinc-200)] dark:shadow-[inset_0_-1px_0_var(--color-zinc-800)]"
    >
      {tabs.map((tab) => {
        const isActive = tab.segment === active;
        return (
          <Link
            key={tab.segment}
            href={`/dashboard/${tab.segment}`}
            aria-current={isActive ? "page" : undefined}
            className={
              "shrink-0 whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium transition-colors " +
              (isActive
                ? "border-zinc-900 text-zinc-900 dark:border-zinc-100 dark:text-zinc-100"
                : "border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-800 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:text-zinc-200")
            }
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
