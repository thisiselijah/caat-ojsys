import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { listVisibleProblems } from "@/lib/problems";
import { UsageList } from "./usage-list";
import { Narrow } from "../narrow";
import { enforceExamLock } from "@/lib/exam";

export const metadata: Metadata = { title: "題目 | CAAT OJ" };

export default function ProblemsPage() {
  return (
    <Narrow>
      <div className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">題目</h1>
        {/* The list depends on who is logged in, so it streams in. */}
        <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
          <ProblemList />
        </Suspense>
      </div>
    </Narrow>
  );
}

async function ProblemList() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  // During an exam a student stays in it (src/lib/exam.ts).
  await enforceExamLock(user.id, "elsewhere");

  const list = await listVisibleProblems(user);
  const staff = isStaff(user);

  if (list.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
        {staff ? "題庫中還沒有題目，可在管理後台的「題目管理」新增。" : "目前沒有開放的題目。作業或考試開始後，題目會出現在這裡。"}
      </p>
    );
  }

  return (
    <>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        {staff ? `題庫中所有題目（${list.length}）` : `你的課程中已開放的題目（${list.length}）`}
      </p>
      <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
            <tr>
              <th className="w-16 px-4 py-2 font-medium">題號</th>
              <th className="px-4 py-2 font-medium">題目</th>
              <th className="px-4 py-2 font-medium whitespace-nowrap">限制</th>
              <th className="px-4 py-2 font-medium">出現於</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {list.map((p) => (
              <tr key={p.id} className="align-top">
                <td className="px-4 py-3 tabular-nums text-zinc-500">#{p.id}</td>
                <td className="px-4 py-3">
                  <Link href={`/problems/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                    {p.title}
                  </Link>
                </td>
                <td className="px-4 py-3 tabular-nums whitespace-nowrap text-zinc-500">
                  {p.timeLimitMs} ms · {p.memoryLimitKb / 1024} MB
                </td>
                <td className="px-4 py-3">
                  <UsageList usages={p.usages} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
