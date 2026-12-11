import type { Verdict } from "@/db/schema";

/** Display text and colors for judge verdicts (usable in client components). */
export const verdictInfo: Record<Verdict, { short: string; label: string; className: string }> = {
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

export const isFinal = (v: Verdict) => v !== "PENDING" && v !== "JUDGING";

/** What a final verdict's letters stand for. */
const verdictNames: Partial<Record<Verdict, string>> = {
  AC: "Accepted",
  WA: "Wrong Answer",
  TLE: "Time Limit Exceeded",
  MLE: "Memory Limit Exceeded",
  OLE: "Output Limit Exceeded",
  RE: "Runtime Error",
  CE: "Compile Error",
  SE: "System Error",
};

/** The hover text of a verdict's letters: "Wrong Answer：答案錯誤". */
export function verdictHint(v: Verdict): string {
  const name = verdictNames[v];
  return name ? `${name}：${verdictInfo[v].label}` : verdictInfo[v].label;
}

/** Seconds a user must wait between submissions, and how many may wait in the queue at once. */
export const SUBMIT_COOLDOWN_SECONDS = 10;
export const MAX_QUEUED_PER_USER = 3;
