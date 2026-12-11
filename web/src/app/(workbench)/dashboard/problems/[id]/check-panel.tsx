"use client";

import { useState, useTransition } from "react";
import { primaryButtonClass } from "@/components/form-styles";
import { isFinal, verdictInfo } from "@/lib/verdicts";
import { acceptAnswers, loadCheckOutput, type SimpleResult } from "./actions";
import type { Check } from "./data";
import { formatBytes, linkButtonClass } from "./ui";
import { Flash } from "@/components/flash";

type Row = Check["results"][number];

/** The last check: per case, what was expected and what the reference printed. */
export function CheckPanel({ problemId, check }: { problemId: number; check: Check | null }) {
  if (!check) {
    return (
      <p className="p-3 text-sm text-zinc-500">
        還沒驗證過。參考解會走和學生相同的 worker、編譯方式和限制，逐筆跑過所有測資。
      </p>
    );
  }
  if (!isFinal(check.verdict)) {
    return (
      <p role="status" className="p-3 text-sm text-sky-600 dark:text-sky-400">
        {check.verdict === "PENDING"
          ? "等待 Judge…（一直停在這裡時，請確認 judge worker 有在執行）"
          : "參考解 Judge 中…"}
      </p>
    );
  }
  // Selections belong to one check.
  return <Finished key={check.id} problemId={problemId} check={check} />;
}

function Finished({ problemId, check }: { problemId: number; check: Check }) {
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [result, setResult] = useState<SimpleResult>();
  const [pending, start] = useTransition();

  const fillable = check.stale
    ? []
    : check.results.filter((r) => r.verdict === null && r.actual !== null && r.testcaseId !== null);

  const pick = (id: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const accept = () =>
    start(async () => {
      try {
        setResult(await acceptAnswers(problemId, check.id, [...picked]));
      } catch {
        setResult({ error: "連線失敗，請再試一次" });
      }
    });

  return (
    <div className="flex flex-col">
      {check.stale && (
        <p className="bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          這是修改之前的結果，請重新驗證。
        </p>
      )}
      {check.message && (
        <pre role="alert" className="p-3 font-mono text-xs whitespace-pre-wrap break-all text-red-700 dark:text-red-400">
          {check.message}
        </pre>
      )}
      {fillable.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 border-b border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800">
          <span>有 {fillable.length} 筆可以用參考解的輸出當答案，請確認輸出正確後勾選。</span>
          <button type="button" onClick={() => setPicked(new Set(fillable.map((r) => r.testcaseId!)))} className={linkButtonClass}>
            全選
          </button>
          <button type="button" onClick={accept} disabled={pending || picked.size === 0} className={primaryButtonClass}>
            {pending ? "填入中…" : `填入 ${picked.size} 筆並重新驗證`}
          </button>
        </div>
      )}
      {result && (
        <Flash of={result} tone={"error" in result ? "error" : "success"} className="px-3 py-2">
          {"error" in result ? result.error : result.message}
        </Flash>
      )}
      <ol className="divide-y divide-zinc-100 text-xs dark:divide-zinc-800/60">
        {check.results.map((r) => (
          <CaseRow
            key={r.position}
            problemId={problemId}
            checkId={check.id}
            row={r}
            stale={check.stale}
            picked={r.testcaseId !== null && picked.has(r.testcaseId)}
            onPick={fillable.includes(r) ? () => pick(r.testcaseId!) : undefined}
          />
        ))}
      </ol>
    </div>
  );
}

function CaseRow({
  problemId,
  checkId,
  row: r,
  stale,
  picked,
  onPick,
}: {
  problemId: number;
  checkId: number;
  row: Row;
  stale: boolean;
  picked: boolean;
  onPick?: () => void;
}) {
  const [whole, setWhole] = useState<string | null>(null);
  const [loading, start] = useTransition();
  const passed = r.verdict === "AC";

  const showAll = () =>
    start(async () => {
      try {
        setWhole(await loadCheckOutput(problemId, checkId, r.position));
      } catch {
        // The button stays, to try again.
      }
    });

  const block = (label: string, text: string | null, none = "—") => (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-zinc-500">{label}</span>
      <pre className="max-h-40 overflow-auto rounded bg-zinc-50 px-2 py-1 font-mono whitespace-pre-wrap break-all dark:bg-zinc-900">
        {text === null ? none : text || "（空）"}
      </pre>
    </div>
  );

  return (
    <li className="flex gap-2 px-3 py-2">
      <span className="w-5 shrink-0">
        {onPick && (
          <input type="checkbox" checked={picked} onChange={onPick} aria-label={`採用第 ${r.position} 筆的輸出當答案`} />
        )}
      </span>
      {/* Passed cases stay folded; the others are what the TA has to look at. */}
      <details open={!passed} className="min-w-0 flex-1">
        <summary className="cursor-pointer tabular-nums">
          <span className="mr-2 text-zinc-500">#{r.position}</span>
          <span
            className={
              "mr-2 rounded px-1.5 py-0.5 font-medium " +
              (r.verdict
                ? verdictInfo[r.verdict].className
                : "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300")
            }
          >
            {r.verdict ?? "待確認答案"}
          </span>
          <span className="text-zinc-500">
            {r.timeMs} ms · {(r.memoryKb / 1024).toFixed(1)} MB
            {r.verdict === null && r.actualBytes !== null && ` · 輸出 ${formatBytes(r.actualBytes)}`}
          </span>
        </summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {/* Cases may have changed since a stale check: don't pass their data off as what was run. */}
          {block("輸入", stale ? null : r.input)}
          {block("答案", stale ? null : r.expected, stale ? "—" : "尚無答案")}
          {block(
            "參考解輸出",
            passed ? "（與答案相符）" : (whole ?? r.actual),
            "無法存成答案：含 NUL，或本次輸出超過 32 MB（先填入其他筆再驗證）",
          )}
        </div>
        {r.actualCut && whole === null && (
          <button type="button" onClick={showAll} disabled={loading} className={`mt-1 ${linkButtonClass}`}>
            {loading ? "讀取中…" : "顯示更多輸出"}
          </button>
        )}
        {r.stderr && <div className="mt-2">{block("stderr", r.stderr)}</div>}
      </details>
    </li>
  );
}
