import { Suspense } from "react";
import { Footer } from "@/components/footer";
import { ExamBanner } from "./exam-banner";
import { Sidebar, SidebarSkeleton } from "./sidebar";

/** Logged-in area (courses, assignments, problems): collapsible sidebar + content. */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1">
      {/* The sidebar depends on who is logged in, so it streams in. */}
      <Suspense fallback={<SidebarSkeleton />}>
        <Sidebar />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        <Suspense fallback={null}>
          <ExamBanner />
        </Suspense>
        <main className="w-full flex-1 px-6 pt-16 pb-10 md:pt-10">{children}</main>
        {/* The 外觀 toggle is in the sidebar here. */}
        <Footer toggle={false} />
      </div>
    </div>
  );
}
