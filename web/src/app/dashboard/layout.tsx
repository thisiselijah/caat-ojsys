import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DashboardTabs, TabsView } from "./tabs";

export const metadata: Metadata = {
  title: "管理後台 | CAAT OJ",
};

// No session read here: layouts don't re-render on tab changes, so each page
// does its own requireStaff() check (see src/lib/auth.ts).
export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-10">
      <header className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">管理後台</h1>
        <Link href="/" className="text-sm text-zinc-500 hover:underline dark:text-zinc-400">
          回首頁
        </Link>
      </header>
      {/* The active tab depends on the URL, which isn't known when prerendering dynamic routes. */}
      <Suspense fallback={<TabsView active={null} />}>
        <DashboardTabs />
      </Suspense>
      <main>{children}</main>
    </div>
  );
}
