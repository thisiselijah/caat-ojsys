import type { Verdict } from "@/db/schema";

/**
 * What a page may show of a verdict: the verdict, or HIDDEN — never stored, put
 * in place of a judged result its student may not see yet (an exam whose results
 * aren't released: src/lib/submissions.ts).
 */
export type ShownVerdict = Verdict | "HIDDEN";

/** Display text and colors for judge verdicts (usable in client components). */
export const verdictInfo: Record<ShownVerdict, { short: string; label: string; className: string }> = {
  HIDDEN: { short: "✓", label: "已 Judge（結果於公布後顯示）", className: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200" },
  PENDING: { short: "…", label: "等待 Judge", className: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300" },
  JUDGING: { short: "…", label: "Judge 中", className: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
  AC: { short: "AC", label: "通過", className: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300" },
  WA: { short: "WA", label: "答案錯誤", className: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
  TLE: { short: "TLE", label: "超過時間限制", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  MLE: { short: "MLE", label: "超過記憶體限制", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  OLE: { short: "OLE", label: "輸出過多", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  RE: { short: "RE", label: "執行錯誤", className: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300" },
  CE: { short: "CE", label: "編譯錯誤", className: "bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-100" },
  SE: { short: "SE", label: "系統錯誤", className: "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" },
};

export const isFinal = (v: ShownVerdict) => v !== "PENDING" && v !== "JUDGING";

/** "WA 答案錯誤", "Judge 中", "已 Judge（結果於公布後顯示）". */
export const verdictText = (v: ShownVerdict) =>
  isFinal(v) && v !== "HIDDEN" ? `${v} ${verdictInfo[v].label}` : verdictInfo[v].label;

/** Seconds a user must wait between submissions, and how many may wait in the queue at once. */
export const SUBMIT_COOLDOWN_SECONDS = 10;
export const MAX_QUEUED_PER_USER = 3;
