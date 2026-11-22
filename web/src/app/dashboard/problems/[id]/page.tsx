import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignmentProblems, assignments, courses, problems, testcases } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import { isLanguageId, languageLabel } from "@/lib/languages";
import { ActionButton, DeleteButton } from "@/components/delete-button";
import {
  addTestcase,
  clearReference,
  deleteProblem,
  deleteTestcase,
  saveReference,
  toggleSample,
  updateProblem,
} from "../actions";
import { TESTCASES_MAX } from "../constants";
import { ProblemForm } from "../problem-form";
import { ReferenceForm } from "./reference-form";
import { TestcaseForm } from "./testcase-form";

export default function EditProblemPage(props: PageProps<"/dashboard/problems/[id]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/dashboard/problems" className="self-start text-sm text-zinc-500 hover:underline dark:text-zinc-400">
        ← 返回題庫
      </Link>
      {/* params and the session are request-time data, so they stream in. */}
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Editor params={props.params} />
      </Suspense>
    </div>
  );
}

const PREVIEW_CHARS = 120;

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

async function Editor({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff();

  const problemId = Number((await params).id);
  if (!Number.isInteger(problemId) || problemId <= 0) notFound();

  const [problem] = await db.select().from(problems).where(eq(problems.id, problemId)).limit(1);
  if (!problem) notFound();

  // Only a preview and the size of each case: test data can be megabytes.
  const cases = await db
    .select({
      id: testcases.id,
      isSample: testcases.isSample,
      inputPreview: sql<string>`left(${testcases.input}, ${PREVIEW_CHARS})`,
      outputPreview: sql<string>`left(${testcases.output}, ${PREVIEW_CHARS})`,
      inputBytes: sql<number>`octet_length(${testcases.input})`,
      outputBytes: sql<number>`octet_length(${testcases.output})`,
    })
    .from(testcases)
    .where(eq(testcases.problemId, problemId))
    .orderBy(asc(testcases.position), asc(testcases.id));

  const usages = await db
    .select({ title: assignments.title, course: courses.nameZh })
    .from(assignmentProblems)
    .innerJoin(assignments, eq(assignments.id, assignmentProblems.assignmentId))
    .innerJoin(courses, eq(courses.id, assignments.courseId))
    .where(eq(assignmentProblems.problemId, problemId));

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm tabular-nums text-zinc-500">#{problem.id}</p>
          <h2 className="text-xl font-semibold tracking-tight">{problem.title}</h2>
        </div>
        <Link href={`/problems/${problem.id}`} className="text-sm font-medium underline underline-offset-4">
          查看學生看到的題目頁 →
        </Link>
      </header>

      <nav aria-label="區塊" className="flex flex-wrap gap-4 text-sm text-zinc-500">
        <a href="#basic" className="hover:underline">基本資料</a>
        <a href="#testcases" className="hover:underline">測資（{cases.length}）</a>
        <a href="#reference" className="hover:underline">參考解答</a>
        <a href="#danger" className="hover:underline">刪除</a>
      </nav>

      <Card id="basic" title="基本資料">
        <ProblemForm
          action={updateProblem.bind(null, problem.id)}
          initial={{
            title: problem.title,
            description: problem.description,
            timeLimitMs: problem.timeLimitMs,
            memoryLimitMb: problem.memoryLimitKb / 1024,
          }}
          submitLabel="儲存"
        />
      </Card>

      <Card
        id="testcases"
        title={`測資（${cases.length}／${TESTCASES_MAX}）`}
        description="評測時依序執行。標為「範例」的測資會顯示在學生的題目頁，其餘只有評測時使用。"
      >
        {cases.length === 0 ? (
          <p className="text-sm text-amber-600 dark:text-amber-400">尚無測資，這題還不能評測。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-zinc-500">
                <tr>
                  <th className="w-10 py-1 pr-3 font-medium">#</th>
                  <th className="py-1 pr-3 font-medium">輸入</th>
                  <th className="py-1 pr-3 font-medium">輸出</th>
                  <th className="py-1 pr-3 font-medium">範例</th>
                  <th className="py-1" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 align-top dark:divide-zinc-800/60">
                {cases.map((c, i) => (
                  <tr key={c.id}>
                    <td className="py-2 pr-3 tabular-nums text-zinc-500">{i + 1}</td>
                    {(
                      [
                        [c.inputPreview, c.inputBytes],
                        [c.outputPreview, c.outputBytes],
                      ] as const
                    ).map(([preview, bytes], j) => (
                      <td key={j} className="max-w-64 py-2 pr-3">
                        <pre className="max-h-20 overflow-hidden rounded bg-zinc-50 px-2 py-1 font-mono text-xs whitespace-pre-wrap break-all dark:bg-zinc-900">
                          {preview || "（空）"}
                          {preview.length >= PREVIEW_CHARS && "…"}
                        </pre>
                        <span className="text-xs tabular-nums text-zinc-400">{formatBytes(bytes)}</span>
                      </td>
                    ))}
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {c.isSample && <span className="mr-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-800 dark:bg-sky-950 dark:text-sky-300">範例</span>}
                      <ActionButton
                        action={toggleSample.bind(null, problem.id, c.id)}
                        label={c.isSample ? "取消" : "設為範例"}
                      />
                    </td>
                    <td className="py-2 text-right">
                      <DeleteButton
                        action={deleteTestcase.bind(null, problem.id, c.id)}
                        confirmText={`刪除第 ${i + 1} 筆？`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <h4 className="mb-2 text-sm font-medium">新增測資</h4>
          <TestcaseForm action={addTestcase.bind(null, problem.id)} />
        </div>
      </Card>

      <Card
        id="reference"
        title="參考解答"
        description="只有教師與助教看得到，學生不會看到。之後可用來驗證測資（以參考解答跑出正確輸出）。"
      >
        <p className="text-sm">
          目前：
          {problem.referenceLanguage ? (
            <span className="font-medium">{languageLabel(problem.referenceLanguage)}</span>
          ) : (
            <span className="text-zinc-500">尚未設定</span>
          )}
        </p>
        <ReferenceForm
          // Remount after clearing / saving elsewhere so the editor shows what's stored.
          key={`${problem.referenceLanguage ?? "none"}:${problem.referenceCode?.length ?? 0}`}
          action={saveReference.bind(null, problem.id)}
          // A reference in a language we no longer offer is shown but edited as C++.
          initialLanguage={isLanguageId(problem.referenceLanguage) ? problem.referenceLanguage : null}
          initialCode={problem.referenceCode}
        />
        {problem.referenceLanguage && (
          <DeleteButton
            action={clearReference.bind(null, problem.id)}
            label="清除參考解答"
            confirmText="清除後無法復原，確定？"
          />
        )}
      </Card>

      <Card id="danger" title="刪除題目">
        {usages.length > 0 ? (
          <p className="text-sm text-zinc-500">
            此題目仍被 {usages.length} 份作業使用（{usages.map((u) => `${u.course}「${u.title}」`).join("、")}），
            需先從作業中移除才能刪除。
          </p>
        ) : (
          <DeleteButton
            action={deleteProblem.bind(null, problem.id)}
            label="刪除題目"
            confirmText={`刪除 #${problem.id}「${problem.title}」及其 ${cases.length} 筆測資？`}
          />
        )}
      </Card>
    </>
  );
}

function Card({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="flex scroll-mt-6 flex-col gap-4 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
      <div>
        <h3 className="font-medium">{title}</h3>
        {description && <p className="text-sm text-zinc-500 dark:text-zinc-400">{description}</p>}
      </div>
      {children}
    </section>
  );
}
