// What 測試 in the editor takes and answers: right or wrong per sample and, for a wrong answer, where
// its output first differs from the sample's. Only a short piece of that one line: in a
// function problem the program is linked with the driver, and could print it. Submitting
// never shows this (worker/src/judge.rs keeps no output).

export type SampleVerdict = "pass" | "wrong" | "error" | "memory" | "output" | "endless" | "skipped";

/** The student's own cases, sent along with the code and stored in their browser only. */
export const CUSTOM_CASES_MAX = 5;
/** Per side of a case. */
export const CUSTOM_CASE_MAX_BYTES = 16 * 1024;
/** `expected` null: nothing to compare with, the output is shown (whole programs only). */
export type CustomCase = { input: string; expected: string | null };

/** "ran": ended well, with nothing to compare with. `output`: its start, for those cases only. */
export type CustomResult = {
  verdict: SampleVerdict | "ran";
  diff: SampleDiff | null;
  output: { text: string; cut: boolean } | null;
};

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
  | { status: "done"; samples: SampleVerdict[]; diffs: (SampleDiff | null)[]; custom: CustomResult[] }
  | { status: "compile_error"; message: string }
  /** Not the student's fault. */
  | { status: "unavailable"; message: string };
