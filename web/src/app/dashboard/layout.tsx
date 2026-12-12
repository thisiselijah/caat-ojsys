import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { unlessDatabaseDown } from "@/db/errors";
import { getCurrentUser, isStaff, isTeacher } from "@/lib/auth";
import { DashboardTabs, TabsView } from "./tabs";

export const metadata: Metadata = {
  title: "管理後台 | CAAT OJ",
};

// The session is read here only to pick the tabs. Layouts don't re-render on tab
// changes, so each page does its own check (see src/lib/auth.ts).
export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-10">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">管理後台</h1>
        <div className="flex items-center gap-4">
          <ThemeToggle />
          <Link href="/" className="text-sm text-zinc-500 hover:underline dark:text-zinc-400">
            回首頁
          </Link>
        </div>
      </header>
      {/* The tabs depend on who is looking and on the URL, so they stream in. */}
      <Suspense fallback={<TabsView active={null} access={null} />}>
        <Tabs />
      </Suspense>
      <main>{children}</main>
    </div>
  );
}

async function Tabs() {
  // Without the database: no tabs, but the page (the monitor says the database is down) stays.
  const user = await unlessDatabaseDown(getCurrentUser, null);
  const access = user && isStaff(user) ? (isTeacher(user) ? "teacher" : "ta") : null;
  return <DashboardTabs access={access} />;
}
