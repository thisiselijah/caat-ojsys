import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { getVisibleProblem } from "@/lib/problems";
import { getSubmitTargets } from "@/lib/submissions";
import { Markdown } from "@/components/markdown";
import { UsageList } from "../usage-list";
import { CodeEditor } from "./code-editor";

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

  // Problems the user may not see get the same 404 as missing ones,
  // so students can't probe which ids exist.
  const problem = await getVisibleProblem(user, problemId);
  if (!problem) notFound();

  // ?a=<assignmentId> (links from an assignment page) preselects where to submit.
  const a = Number((await searchParams).a);
  const { targets, practice } = await getSubmitTargets(user, problem.id);

  return (
    // Container query (@4xl ≈ 56rem of *content* width, not viewport): two panes
    // side by side when there's room — sooner when the sidebar is collapsed —
    // otherwise statement above editor. In two-pane mode each pane is one screen
    // tall: the statement scrolls on its own and the editor fills its column.
    <div className="@container mx-auto w-full max-w-[1600px]">
      <div className="flex flex-col gap-8 @4xl:grid @4xl:grid-cols-2 @4xl:gap-6">
        <article className="flex min-w-0 flex-col gap-6 @4xl:h-[calc(100dvh-5rem)] @4xl:overflow-y-auto @4xl:pr-3">
          <header className="flex flex-col gap-3 border-b border-zinc-200 pb-5 dark:border-zinc-800">
            <p className="text-sm tabular-nums text-zinc-500">#{problem.id}</p>
            <h1 className="text-3xl font-semibold tracking-tight">{problem.title}</h1>
            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <div className="flex gap-2">
                <dt className="text-zinc-500">時間限制</dt>
                <dd className="tabular-nums">{problem.timeLimitMs} ms</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-zinc-500">記憶體限制</dt>
                <dd className="tabular-nums">{problem.memoryLimitKb / 1024} MB</dd>
              </div>
            </dl>
            {problem.usages.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-zinc-500">出現於</span>
                <UsageList usages={problem.usages} />
              </div>
            )}
          </header>

          {problem.description ? (
            <Markdown>{problem.description}</Markdown>
          ) : (
            <p className="text-zinc-500">（此題尚未填寫敘述）</p>
          )}

          {problem.samples.map((s, i) => (
            <section key={s.id} className="flex flex-col gap-2">
              <h2 className="font-medium">範例 {i + 1}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ["輸入", s.input],
                    ["輸出", s.output],
                  ] as const
                ).map(([label, text]) => (
                  <div key={label} className="flex min-w-0 flex-col gap-1">
                    <span className="text-xs text-zinc-500">{label}</span>
                    <pre className="max-h-64 overflow-auto rounded-md bg-zinc-100 p-3 font-mono text-xs whitespace-pre dark:bg-zinc-900">
                      {text}
                    </pre>
                  </div>
                ))}
              </div>
            </section>
          ))}

          {isStaff(user.identity) && (
            <p className="border-t border-zinc-200 pt-4 text-xs text-zinc-500 dark:border-zinc-800">
              題目內容可在
              <Link href="/dashboard/problems" className="mx-1 font-medium underline underline-offset-4">
                題目管理
              </Link>
              維護。
            </p>
          )}
        </article>

        <section aria-label="程式碼" className="flex min-w-0 flex-col @4xl:h-[calc(100dvh-5rem)]">
          <CodeEditor
            problemId={problem.id}
            targets={targets}
            practice={practice}
            defaultAssignmentId={Number.isInteger(a) ? a : null}
          />
        </section>
      </div>
    </div>
  );
}
