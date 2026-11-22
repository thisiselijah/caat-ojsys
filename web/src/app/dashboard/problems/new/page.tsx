import Link from "next/link";
import { Suspense } from "react";
import { requireStaff } from "@/lib/auth";
import { createProblem } from "../actions";
import { ProblemForm } from "../problem-form";

export default function NewProblemPage() {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/dashboard/problems" className="self-start text-sm text-zinc-500 hover:underline dark:text-zinc-400">
        ← 返回題庫
      </Link>
      <header>
        <h2 className="text-xl font-semibold tracking-tight">新增題目</h2>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          先填寫基本資料；建立後會進入題目編輯頁，再設定函式簽名、測資與參考解，並直接驗證。
        </p>
      </header>
      {/* The staff check reads the session, so it streams in. */}
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Form />
      </Suspense>
    </div>
  );
}

async function Form() {
  await requireStaff();
  return <ProblemForm action={createProblem} submitLabel="建立並繼續" />;
}
