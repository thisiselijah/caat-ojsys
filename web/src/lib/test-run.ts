// What 測試 in the editor answers. Right or wrong per sample, and nothing the program printed:
// in a function problem that could be the driver, which is compiled along with it.

export type SampleVerdict = "pass" | "wrong" | "error" | "memory" | "output" | "endless" | "skipped";

export type TestResult =
  | { status: "done"; samples: SampleVerdict[] }
  | { status: "compile_error"; message: string }
  /** Not the student's fault. */
  | { status: "unavailable"; message: string };

export const sampleVerdictInfo: Record<SampleVerdict, { label: string; className: string }> = {
  pass: { label: "正確", className: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300" },
  wrong: { label: "答案錯誤", className: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
  error: { label: "執行錯誤", className: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300" },
  memory: { label: "超過記憶體限制", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  output: { label: "輸出過多", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  endless: { label: "沒有結束，已中止", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  skipped: { label: "未執行", className: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300" },
};
