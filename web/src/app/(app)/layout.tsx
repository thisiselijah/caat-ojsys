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
      {/* A page that wants the whole screen (the answer page) marks itself data-no-footer:
          no footer, and from md up the column is one screen tall, so the page doesn't
          scroll and the page fills what the exam banner leaves (h-full). */}
      <div className="group/app flex min-w-0 flex-1 flex-col md:has-data-no-footer:h-dvh">
        <Suspense fallback={null}>
          <ExamBanner />
        </Suspense>
        <main className="w-full flex-1 px-6 pt-16 pb-10 md:pt-10 md:group-has-data-no-footer/app:min-h-0 md:group-has-data-no-footer/app:overflow-y-auto">
          {children}
        </main>
        <Footer className="group-has-data-no-footer/app:hidden" />
      </div>
    </div>
  );
}
