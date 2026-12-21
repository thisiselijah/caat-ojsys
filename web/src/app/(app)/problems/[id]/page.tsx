import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { referenceLinks } from "@/lib/cppreference";
import { getVisibleProblem } from "@/lib/problems";
import { getSubmitTargets } from "@/lib/submissions";
import { ProblemStatement } from "@/components/problem-statement";
import { UsageList } from "../usage-list";
import { Split } from "@/components/split";
import { CodeEditor } from "./code-editor";
import { blockedForProblem, enforceExamLock } from "@/lib/exam";

export default function ProblemPage(props: PageProps<"/problems/[id]">) {
  return (
    // params and the session are request-time data, so everything streams in.
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <Problem params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Problem({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/");

  const { id } = await params;
  const problemId = Number(id);
  if (!Number.isInteger(problemId) || problemId <= 0) notFound();

  // During an exam: its problems only, from where it may be taken (src/lib/exam.ts).
  const lock = await enforceExamLock(user.id, { problemId });
  if (lock && blockedForProblem(lock, problemId)) {
    return (
      <p role="alert" className="mx-auto max-w-xl rounded-xl border border-danger-line bg-danger-soft p-6 text-center text-sm text-danger-strong">
        這場考試只能在指定的考場電腦作答。你目前的 IP：<span className="font-mono">{lock.ip ?? "無法判斷"}</span>。請在考場作答，或告知監考人員。
      </p>
    );
  }

  // Problems the user may not see get the same 404 as missing ones,
  // so students can't probe which ids exist.
  const problem = await getVisibleProblem(user, problemId);
  if (!problem) notFound();

  // ?a=<assignmentId> (links from an assignment page) preselects where to submit.
  const a = Number((await searchParams).a);
  const submit = await getSubmitTargets(user, problem.id);
  // During an exam it can only go to the exam.
  const targets = lock ? submit.targets.filter((t) => lock.exams.some((e) => e.id === t.assignmentId)) : submit.targets;
  const practice = lock ? false : submit.practice;

  return (
    // Container query (@4xl ≈ 56rem of *content* width, not viewport): when there's room
    // (sooner with the sidebar collapsed) three panes like LeetCode's, one screen tall,
    // resized by dragging the handles: the statement on the left, the editor above the
    // submit panel on the right (that split is in editor-panel.tsx). Narrower, stacked.
    <div data-no-footer className="@container mx-auto h-full w-full max-w-[1600px]">
      <Split
        direction="row"
        storageKey="oj:split:statement"
        defaultSize={50}
        min={25}
        max={75}
        label="調整題目與編輯器的寬度"
        // What <main> leaves: data-no-footer makes the layout one screen tall (layout.tsx).
        className="@4xl:h-full"
        first={
          <article className="relative flex min-w-0 flex-col gap-6 @4xl:h-full @4xl:overflow-y-auto @4xl:pr-3">
            <ProblemStatement
              problem={{ ...problem, memoryLimitMb: problem.memoryLimitKb / 1024 }}
              meta={
                !lock &&
                problem.usages.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-zinc-500">出現於</span>
                    <UsageList usages={problem.usages} />
                  </div>
                )
              }
            />

            {isStaff(user) && (
              <p className="border-t border-zinc-200 pt-4 text-xs text-zinc-500 dark:border-zinc-800">
                題目內容可在
                <Link href={`/dashboard/problems/${problem.id}`} className="mx-1 font-medium underline underline-offset-4">
                  題目工作台
                </Link>
                維護。
              </p>
            )}
          </article>
        }
        second={
          <section aria-label="程式碼" className="flex min-w-0 flex-col @4xl:h-full @4xl:pl-3">
            <CodeEditor
              // Another kind of problem, another draft and template.
              key={problem.mode}
              owner={user.account}
              problemId={problem.id}
              mode={problem.mode}
              problemLanguages={problem.languages}
              sampleCount={problem.samples.length}
              starters={Object.fromEntries(problem.starters.map((s) => [s.language, s.code]))}
              targets={targets}
              practice={practice}
              defaultAssignmentId={Number.isInteger(a) ? a : null}
              references={referenceLinks()}
            />
          </section>
        }
      />
    </div>
  );
}
