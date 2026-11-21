import Link from "next/link";
import { Suspense } from "react";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignmentProblems, problems, testcases, users } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import { getLanguage } from "@/lib/languages";
import { primaryButtonClass } from "@/components/form-styles";

export default function ProblemsPage() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-medium">題庫</h2>
        <Link href="/dashboard/problems/new" className={primaryButtonClass}>
          新增題目
        </Link>
      </div>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <ProblemTable />
      </Suspense>
    </div>
  );
}

async function ProblemTable() {
  await requireStaff(); // reads the session, so everything below is request-time

  const list = await db
    .select({
      id: problems.id,
      title: problems.title,
      timeLimitMs: problems.timeLimitMs,
      memoryLimitKb: problems.memoryLimitKb,
      referenceLanguage: problems.referenceLanguage,
      author: users.account,
      testcaseCount: sql<number>`(SELECT count(*)::int FROM ${testcases} WHERE ${testcases.problemId} = ${problems.id})`,
      sampleCount: sql<number>`(SELECT count(*)::int FROM ${testcases} WHERE ${testcases.problemId} = ${problems.id} AND ${testcases.isSample})`,
      usageCount: sql<number>`(SELECT count(*)::int FROM ${assignmentProblems} WHERE ${assignmentProblems.problemId} = ${problems.id})`,
    })
    .from(problems)
    .leftJoin(users, eq(problems.createdBy, users.id))
    .orderBy(desc(problems.id));

  if (list.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
        題庫中還沒有題目，按右上角「新增題目」開始。
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
      <table className="w-full text-left text-sm">
        <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
          <tr>
            <th className="w-16 px-4 py-2 font-medium">題號</th>
            <th className="px-4 py-2 font-medium">題目</th>
            <th className="px-4 py-2 font-medium whitespace-nowrap">限制</th>
            <th className="px-4 py-2 font-medium">測資</th>
            <th className="px-4 py-2 font-medium whitespace-nowrap">參考解答</th>
            <th className="px-4 py-2 font-medium">使用中</th>
            <th className="px-4 py-2 font-medium">出題者</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {list.map((p) => (
            <tr key={p.id}>
              <td className="px-4 py-3 tabular-nums text-zinc-500">#{p.id}</td>
              <td className="px-4 py-3">
                <Link href={`/dashboard/problems/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                  {p.title}
                </Link>
              </td>
              <td className="px-4 py-3 tabular-nums whitespace-nowrap text-zinc-500">
                {p.timeLimitMs} ms · {p.memoryLimitKb / 1024} MB
              </td>
              <td className="px-4 py-3 tabular-nums whitespace-nowrap">
                {p.testcaseCount === 0 ? (
                  <span className="text-amber-600 dark:text-amber-400">尚無</span>
                ) : (
                  <>
                    {p.testcaseCount} 筆
                    {p.sampleCount > 0 && <span className="text-zinc-500">（範例 {p.sampleCount}）</span>}
                  </>
                )}
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                {p.referenceLanguage ? getLanguage(p.referenceLanguage).label : <span className="text-zinc-400">—</span>}
              </td>
              <td className="px-4 py-3 tabular-nums whitespace-nowrap text-zinc-500">
                {p.usageCount ? `${p.usageCount} 份作業` : "—"}
              </td>
              <td className="px-4 py-3 text-zinc-500">{p.author ?? "（帳號已刪除）"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
