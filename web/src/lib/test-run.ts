// What 測試 in the editor answers. Right or wrong per sample, and nothing the program printed:
// in a function problem that could be the driver, which is compiled along with it.

export type SampleVerdict = "pass" | "wrong" | "error" | "memory" | "output" | "endless" | "skipped";

export type TestResult =
  | { status: "done"; samples: SampleVerdict[] }
  | { status: "compile_error"; message: string }
  /** Not the student's fault. */
  | { status: "unavailable"; message: string };

export const sampleVerdictInfo: Record<SampleVerdict, { label: string; className: string }> = {
  pass: { label: "正確", className: "bg-success-soft text-success-strong" },
  wrong: { label: "答案錯誤", className: "bg-danger-soft text-danger-strong" },
  error: { label: "執行錯誤", className: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300" },
  memory: { label: "超過記憶體限制", className: "bg-warning-soft text-warning-strong" },
  output: { label: "輸出過多", className: "bg-warning-soft text-warning-strong" },
  endless: { label: "沒有結束，已中止", className: "bg-warning-soft text-warning-strong" },
  skipped: { label: "未執行", className: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300" },
};
