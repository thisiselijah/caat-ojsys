import { sampleVerdictInfo, type TestResult } from "@/lib/test-run";

export type TestState =
  | { status: "idle" }
  | { status: "running" }
  /** The request itself failed. */
  | { status: "failed"; message: string }
  | { status: "finished"; result: TestResult; code: string };

export function TestPanel({ test, code, sampleCount }: { test: TestState; code: string; sampleCount: number }) {
  if (sampleCount === 0) return <p className="px-3 py-2 text-zinc-500">這題沒有範例測資，無法測試。</p>;
  if (test.status === "idle") {
    return <p className="px-3 py-2 text-zinc-500">按「測試」檢查範例的答案對不對。不看時間，也不算提交。</p>;
  }
  if (test.status === "running") return <p className="px-3 py-2 text-sky-600 dark:text-sky-400">測試中…</p>;
  if (test.status === "failed") return <p className="px-3 py-2 text-red-600 dark:text-red-400">{test.message}</p>;

  const { result } = test;
  const stale = test.code !== code && <span className="text-amber-600 dark:text-amber-400">程式已修改，請重新測試</span>;

  if (result.status !== "done") {
    const broken = result.status === "compile_error";
    return (
      <div className="flex flex-col gap-2 px-3 py-2">
        <p className="flex flex-wrap gap-x-3 gap-y-1">
          <span className={`font-medium ${broken ? "text-red-600 dark:text-red-400" : "text-amber-600 dark:text-amber-400"}`}>
            {broken ? "編譯錯誤" : "無法測試"}
          </span>
          {stale}
        </p>
        <pre className="font-mono break-words whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{result.message}</pre>
      </div>
    );
  }

  const passed = result.samples.filter((v) => v === "pass").length;
  const all = passed === result.samples.length;
  return (
    <div className="flex flex-col gap-2 px-3 py-2">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={`font-medium ${all ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>
          {all ? "範例全部正確" : "範例未全部正確"}（{passed}／{result.samples.length}）
        </span>
        <span className="text-zinc-500">只看範例、不看時間，不算提交</span>
        {stale}
      </p>
      <ul className="flex flex-col gap-1.5">
        {result.samples.map((verdict, i) => (
          // The samples have no identity of their own here: their order is the statement's.
          <li key={i} className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-zinc-500">範例 {i + 1}</span>
            <span className={`rounded px-1.5 py-0.5 font-medium ${sampleVerdictInfo[verdict].className}`}>
              {sampleVerdictInfo[verdict].label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
