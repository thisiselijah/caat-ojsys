"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";

const tabs = [
  { segment: "accounts", label: "帳號管理" },
  { segment: "courses", label: "課程管理" },
  { segment: "problems", label: "題目管理" },
  { segment: "settings", label: "系統設定" },
] as const;

/** Highlights the tab for the current URL. Render inside <Suspense> (it reads URL data). */
export function DashboardTabs() {
  return <TabsView active={useSelectedLayoutSegment()} />;
}

/** The tab bar itself; with `active={null}` it is the static Suspense fallback. */
export function TabsView({ active }: { active: string | null }) {
  return (
    <nav aria-label="管理後台" className="flex gap-1 border-b border-zinc-200 dark:border-zinc-800">
      {tabs.map((tab) => {
        const isActive = tab.segment === active;
        return (
          <Link
            key={tab.segment}
            href={`/dashboard/${tab.segment}`}
            aria-current={isActive ? "page" : undefined}
            className={
              "-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors " +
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
