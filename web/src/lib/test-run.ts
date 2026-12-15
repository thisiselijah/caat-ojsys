// What 測試 in the editor answers: right or wrong per sample and, for a wrong answer, where
// its output first differs from the sample's. Only a short piece of that one line: in a
// function problem the program is linked with the driver, and could print it. Submitting
// never shows this (worker/src/judge.rs keeps no output).

export type SampleVerdict = "pass" | "wrong" | "error" | "memory" | "output" | "endless" | "skipped";

/** A short piece of one output line; `mark` is where it differs from the other side. */
export type LinePiece = { head: string; mark: string; tail: string; cutStart: boolean; cutEnd: boolean };

/** Where a wrong answer first differs. `line` counts from 1; a null side has no such line. */
export type SampleDiff = {
  line: number;
  expected: LinePiece | null;
  actual: LinePiece | null;
  expectedLines: number;
  actualLines: number;
};

export type TestResult =
  /** `diffs[i]`: sample i's, when it is a wrong answer; otherwise null. */
  | { status: "done"; samples: SampleVerdict[]; diffs: (SampleDiff | null)[] }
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
