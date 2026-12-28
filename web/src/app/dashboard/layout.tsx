import type { Metadata } from "next";
import { Suspense } from "react";
import { Sidebar, SidebarSkeleton } from "@/app/(app)/sidebar";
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
    <div className="flex flex-1">
      {/* The same sidebar as on the student pages; it holds the theme toggle and the logout. */}
      <Suspense fallback={<SidebarSkeleton />}>
        <Sidebar />
      </Suspense>
      <div className="min-w-0 flex-1">
        {/* pt-16 on a phone: the sidebar's menu button floats over the top. */}
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 pt-16 pb-10 md:pt-10">
          <h1 className="text-2xl font-semibold tracking-tight">管理後台</h1>
          {/* The tabs depend on who is looking and on the URL, so they stream in. */}
          <Suspense fallback={<TabsView active={null} access={null} />}>
            <Tabs />
          </Suspense>
          <main>{children}</main>
        </div>
      </div>
    </div>
  );
}

async function Tabs() {
  // Without the database: no tabs, but the page (the monitor says the database is down) stays.
  const user = await unlessDatabaseDown(getCurrentUser, null);
  const access = user && isStaff(user) ? (isTeacher(user) ? "teacher" : "ta") : null;
  return <DashboardTabs access={access} />;
}
