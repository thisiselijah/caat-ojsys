import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { isTeacher, requireStaff } from "@/lib/auth";
import { getWorkbench } from "./data";
import { BackToBank } from "./ui";
import { Workbench } from "./workbench";

export const metadata: Metadata = {
  title: "編輯題目 | CAAT OJ",
};

// A page of its own: it lives in (workbench) so that it doesn't get the
// dashboard's layout (title, tabs, narrow column). The URL is the same.
export default function ProblemWorkbenchPage(props: PageProps<"/dashboard/problems/[id]">) {
  return (
    // One screen tall on desktop: the panes scroll, not the page.
    <main className="flex w-full flex-1 flex-col p-3 lg:h-dvh lg:min-h-[36rem] lg:flex-none">
      {/* params and the session are request-time data, so they stream in. */}
      <Suspense fallback={<Loading />}>
        <Editor params={props.params} />
      </Suspense>
    </main>
  );
}

function Loading() {
  return (
    <div className="flex items-center gap-3">
      <BackToBank />
      <p className="text-sm text-zinc-500">載入中…</p>
    </div>
  );
}

async function Editor({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();

  const problemId = Number((await params).id);
  if (!Number.isInteger(problemId) || problemId <= 0) notFound();
  const data = await getWorkbench(problemId);
  if (!data) notFound();

  return <Workbench key={data.id} data={data} teacher={isTeacher(user)} />;
}
