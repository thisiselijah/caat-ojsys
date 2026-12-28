import "server-only";
import { deleteCachedFile, exitedOk, isProgramFailure, overflowed, runCommand, runPiped, type Cmd, type Meter, type RunResult } from "@/lib/go-judge";
import type { LanguageId } from "@/lib/languages";
import type { CustomCase, CustomResult, LinePiece, SampleDiff, SampleVerdict, TestResult } from "@/lib/test-run";

// 測試: is the code right on the samples, and on the student's own cases? Time isn't judged, nothing is stored and the
// queue isn't involved.
//
// Compiling and comparing must come out as when submitting, so this mirrors
// worker/src/judge.rs; e2e/test-run.test.mjs runs the same programs through both.

const ENV = "PATH=/usr/local/bin:/usr/bin:/bin";
const PYTHON = "/usr/local/bin/python3.12";
const GCC_FLAGS = ["-O2", "-pipe", "-DONLINE_JUDGE"];
const DRIVER_GCC_FLAGS = ["-O2", "-DONLINE_JUDGE"];

/** Per language, as Lang in the worker: the source file, what the build leaves, and how to run it. */
const toolchains: Record<LanguageId, { source: string; program: string; build: string[]; run: string[] }> = {
  c: { source: "main.c", program: "main", build: ["/usr/bin/gcc", "-std=gnu11", ...GCC_FLAGS, "-o", "main", "main.c", "-lm"], run: ["main"] },
  cpp: { source: "main.cpp", program: "main", build: ["/usr/bin/g++", "-std=gnu++17", ...GCC_FLAGS, "-o", "main", "main.cpp"], run: ["main"] },
  // Only a syntax check: a SyntaxError is a CE, as in the compiled languages.
  python: { source: "main.py", program: "main.py", build: [PYTHON, "-m", "py_compile", "main.py"], run: [PYTHON, "-B", "main.py"] },
};
const SEC = 1e9;
const MB = 1 << 20;
/** Function problems: force-included, so that neither side needs headers. C++ also gets
 * bits/stdc++.h, by an -include of its own: see CPP_HEADER in the worker. */
const PRELUDES = {
  cpp: "using namespace std;\n",
  c: ["stdio", "stdlib", "string", "math", "stdbool", "stdint", "limits", "ctype"].map((h) => `#include <${h}.h>\n`).join(""),
};

/**
 * Function problems, per language: the student's file, the driver's file and how to
 * build them together. C and C++ get the driver through stdin (`feeder`); Python can't
 * compile ahead, so its driver is main.py next to solution.py when it runs.
 */
const linked = {
  c: { solution: "solution.c", driver: "main.c", cc: ["/usr/bin/gcc", "-std=gnu11"], x: "c", libs: ["-lm"] },
  cpp: { solution: "solution.cpp", driver: "main.cpp", cc: ["/usr/bin/g++", "-std=gnu++17"], x: "c++", libs: [] },
} as const;
const MESSAGE_MAX_CHARS = 8000;
// Not the problem's time limit: only what ends a program that never would. As long as
// the longest time limit a problem can have (dashboard/problems/constants.ts).
const SAFETY_CPU_SECONDS = 10;
const SAFETY_CLOCK_SECONDS = 15;
/** Once this has passed the remaining samples are skipped. */
const TOTAL_BUDGET_MS = 20_000;

const MISMATCH = "無法和本題的 Judge 程式一起編譯：請保持起始碼裡的函式簽名不變，而且不要自己寫 main()";
const UNVERIFIED = "此題的 Judge 程式無法使用或尚未通過驗證，請聯絡助教";

export type TestProblem = {
  memoryLimitKb: number;
  /** Function problems: the hidden main. null: a whole program. */
  driver: string | null;
  /** The reference passed at the current revision, so a failed link is the student's. */
  verified: boolean;
  samples: { input: string; output: string }[];
  /** The student's. With a driver each has an expected output (the route checks). */
  custom: CustomCase[];
};

/** `language`: for a function problem, one it has a driver in (the route checks). */
export async function testOnSamples(base: string, language: LanguageId, code: string, problem: TestProblem, meter: Meter): Promise<TestResult> {
  const { driver } = problem;
  const compiled =
    driver === null
      ? await runCommand(base, program(language, code), meter)
      : language === "python"
        ? await runCommand(base, pythonWithDriver(code, driver), meter)
        : await runPiped(base, feeder(language, driver), compiler(language, code, { withDriver: true, output: true }), meter);
  // What the build leaves for running, by name: all of it, or nothing.
  const run = driver !== null && language === "python" ? ["main.py", "solution.py"] : [toolchains[language].program];
  const ids = run.map((name) => compiled.fileIds?.[name]);
  const exe = ids.every((id) => id !== undefined) ? Object.fromEntries(run.map((name, i) => [name, ids[i]!])) : null;
  try {
    if (!exe || !exitedOk(compiled)) {
      if (!isProgramFailure(compiled)) throw new Error(`compiling a test: ${compiled.status} ${compiled.error ?? ""}`);
      // Python's check never sees the driver: its message is the student's own.
      if (driver === null || language === "python") return { status: "compile_error", message: compilerMessage(compiled) };

      // That output quotes the driver: show what the student's code gives on its own.
      const alone = await runCommand(base, compiler(language, code, { withDriver: false, output: false }), meter);
      if (!exitedOk(alone)) {
        if (!isProgramFailure(alone)) throw new Error(`compiling a test alone: ${alone.status} ${alone.error ?? ""}`);
        return { status: "compile_error", message: compilerMessage(alone) };
      }
      return problem.verified
        ? { status: "compile_error", message: MISMATCH }
        : { status: "unavailable", message: UNVERIFIED };
    }
    return { status: "done", ...(await runCases(base, toolchains[language].run, exe, problem, meter)) };
  } finally {
    for (const id of ids) if (id) await deleteCachedFile(base, id);
  }
}

/** A whole program in any language. */
function program(language: LanguageId, code: string): Cmd {
  const tool = toolchains[language];
  return {
    ...buildLimits,
    args: tool.build,
    copyIn: { [tool.source]: { content: code } },
    copyOutCached: [tool.program],
  };
}

const buildLimits = {
  env: [ENV],
  files: [{ content: "" }, { name: "stdout", max: 64 * 1024, pipe: true }, { name: "stderr", max: 64 * 1024, pipe: true }],
  cpuLimit: 10 * SEC,
  clockLimit: 30 * SEC,
  memoryLimit: 1024 * MB,
  stackLimit: 256 * MB,
  procLimit: 50,
  copyOut: ["stdout", "stderr"],
} satisfies Partial<Cmd>;

/**
 * Function problems in C or C++, with the prelude. `withDriver`: the driver comes from
 * `feeder` through stdin and includes the solution; without -pipe, so cc1/cc1plus
 * (holding the driver) is gone before the assembler runs the solution's `.incbin`s.
 */
function compiler(language: "c" | "cpp", solution: string, { withDriver, output }: { withDriver: boolean; output: boolean }): Cmd {
  const l = linked[language];
  const args: string[] = [...l.cc, ...(withDriver ? DRIVER_GCC_FLAGS : GCC_FLAGS)];
  if (language === "cpp") args.push("-include", "bits/stdc++.h");
  args.push("-include", "prelude.h");
  if (output) args.push("-o", "main");
  else args.push("-fsyntax-only");
  args.push(...(withDriver ? ["-x", l.x, "-"] : [l.solution]));
  if (output) args.push(...l.libs);

  const [, stdout, stderr] = buildLimits.files;
  return {
    ...buildLimits,
    files: [withDriver ? null : { content: "" }, stdout, stderr],
    args,
    copyIn: { [l.solution]: { content: solution }, "prelude.h": { content: PRELUDES[language] } },
    copyOutCached: output ? ["main"] : [],
  };
}

/**
 * Python function problems: the syntax check sees only the student's file, so its
 * message never quotes the driver; the driver is only kept, to run next to it.
 */
function pythonWithDriver(solution: string, driver: string): Cmd {
  return {
    ...buildLimits,
    args: [PYTHON, "-m", "py_compile", "solution.py"],
    copyIn: { "solution.py": { content: solution }, "main.py": { content: driver } },
    copyOutCached: ["main.py", "solution.py"],
  };
}

/**
 * The driver, piped into the compiler by `cat` in a sandbox of its own: the solution
 * compiles where there is no driver file to #include or .incbin (feeder in the worker).
 */
function feeder(language: "c" | "cpp", driver: string): Cmd {
  const file = linked[language].driver;
  return {
    args: ["/bin/cat", file],
    env: [ENV],
    files: [{ content: "" }, null, { name: "stderr", max: 4096, pipe: true }],
    cpuLimit: 5 * SEC,
    clockLimit: 30 * SEC,
    memoryLimit: 64 * MB,
    stackLimit: 8 * MB,
    procLimit: 1,
    copyIn: { [file]: { content: `#line 1 "${file}"\n${driver}` } },
    copyOut: [],
    copyOutCached: [],
  };
}

function compilerMessage(r: RunResult): string {
  let out = r.files?.stderr ?? "";
  if (!out.trim()) out = r.files?.stdout ?? "";
  if (r.status === "Time Limit Exceeded") out = `編譯逾時（超過 10 秒）\n${out}`;
  else if (!out.trim()) out = `${r.status} ${r.error ?? ""}`;
  return out.length > MESSAGE_MAX_CHARS ? `${out.slice(0, MESSAGE_MAX_CHARS)}\n…（已截斷）` : out;
}

/** `files`: what the build left, by name (go-judge file ids). */
async function runCases(
  base: string,
  args: string[],
  files: Record<string, string>,
  problem: TestProblem,
  meter: Meter,
): Promise<{ samples: SampleVerdict[]; diffs: (SampleDiff | null)[]; custom: CustomResult[] }> {
  const memory = problem.memoryLimitKb * 1024;
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const results: CustomResult[] = [];

  // The samples first, then the student's own, within one budget.
  const cases: CustomCase[] = [...problem.samples.map((s) => ({ input: s.input, expected: s.output })), ...problem.custom];
  for (const { input, expected } of cases) {
    // One endless run is answer enough; don't wait for it on every case.
    if (results.some((r) => r.verdict === "endless") || Date.now() > deadline) {
      results.push({ verdict: "skipped", diff: null, output: null });
      continue;
    }
    const r = await runCommand(base, {
      args,
      env: [ENV],
      files: [
        { content: input },
        { name: "stdout", max: Math.min(Buffer.byteLength(expected ?? "") * 2 + MB, 64 * MB), pipe: true },
        { name: "stderr", max: 4096, pipe: true },
      ],
      cpuLimit: SAFETY_CPU_SECONDS * SEC,
      clockLimit: SAFETY_CLOCK_SECONDS * SEC,
      memoryLimit: memory,
      stackLimit: memory,
      procLimit: 1,
      copyIn: Object.fromEntries(Object.entries(files).map(([name, fileId]) => [name, { fileId }])),
      copyOut: ["stdout"],
      copyOutCached: [],
    }, meter);
    const stdout = r.files?.stdout ?? "";
    const verdict = caseVerdict(r, expected);
    results.push({
      verdict,
      diff: verdict === "wrong" && expected !== null ? firstDifference(stdout, expected) : null,
      // Never with a driver: the program is linked with it, and could print it.
      output: expected === null && problem.driver === null ? outputStart(stdout) : null,
    });
  }
  const samples = results.slice(0, problem.samples.length);
  return {
    // Always compared with an answer, so never "ran".
    samples: samples.map((r) => r.verdict as SampleVerdict),
    diffs: samples.map((r) => r.diff),
    custom: results.slice(problem.samples.length),
  };
}

const OUTPUT_SHOWN_CHARS = 4096;

function outputStart(text: string): { text: string; cut: boolean } {
  if (text.length <= OUTPUT_SHOWN_CHARS) return { text, cut: false };
  const end = isHighSurrogate(text[OUTPUT_SHOWN_CHARS - 1]) ? OUTPUT_SHOWN_CHARS - 1 : OUTPUT_SHOWN_CHARS;
  return { text: text.slice(0, end), cut: true };
}

function caseVerdict(r: RunResult, expected: string | null): SampleVerdict | "ran" {
  // First: past the limit the program keeps running and usually times out as well.
  if (overflowed(r, "stdout")) return "output";
  if (exitedOk(r)) {
    if (expected === null) return "ran";
    return sameOutput(r.files?.stdout ?? "", expected) ? "pass" : "wrong";
  }
  if (!isProgramFailure(r)) throw new Error(`running a test: ${r.status} ${r.error ?? ""}`);
  if (r.status === "Time Limit Exceeded") return "endless";
  if (r.status === "Memory Limit Exceeded") return "memory";
  if (r.status === "Output Limit Exceeded") return "output";
  return "error";
}

/** Like same_output in the worker: trailing blanks of each line and trailing empty lines don't count. */
function sameOutput(actual: string, expected: string): boolean {
  const a = outputLines(actual);
  const b = outputLines(expected);
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

function outputLines(text: string): string[] {
  const all = text.split("\n").map(trimLineEnd);
  while (all.length > 0 && all[all.length - 1] === "") all.pop();
  return all;
}

/** How much of a line is shown, and how much of it before the difference. */
const PIECE_CHARS = 80;
const PIECE_BEFORE = 20;

/** Where two outputs first differ, as sameOutput compares them: the first line that isn't the same. */
function firstDifference(actual: string, expected: string): SampleDiff {
  const a = outputLines(actual);
  const b = outputLines(expected);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const mine: string | undefined = a[i];
  const theirs: string | undefined = b[i];

  // What the two lines share at the start and at the end isn't marked.
  let start = 0;
  let end = 0;
  if (mine !== undefined && theirs !== undefined) {
    const most = Math.min(mine.length, theirs.length);
    while (start < most && mine[start] === theirs[start]) start++;
    if (start > 0 && isHighSurrogate(mine[start - 1])) start--;
    while (end < most - start && mine[mine.length - 1 - end] === theirs[theirs.length - 1 - end]) end++;
    if (end > 0 && isLowSurrogate(mine[mine.length - end])) end--;
  }
  const piece = (line: string | undefined) => (line === undefined ? null : linePiece(line, start, line.length - end));
  return { line: i + 1, expected: piece(theirs), actual: piece(mine), expectedLines: b.length, actualLines: a.length };
}

/** At most PIECE_CHARS of `line`, from a little before `from`; `from`..`to` is marked. */
function linePiece(line: string, from: number, to: number): LinePiece {
  let start = Math.max(0, from - PIECE_BEFORE);
  if (start > 0 && isLowSurrogate(line[start])) start--;
  let end = Math.min(line.length, start + PIECE_CHARS);
  if (end < line.length && isHighSurrogate(line[end - 1])) end--;
  const stop = Math.min(to, end);
  return {
    head: line.slice(start, from),
    mark: line.slice(from, stop),
    tail: line.slice(stop, end),
    cutStart: start > 0,
    cutEnd: end < line.length,
  };
}

const isHighSurrogate = (c: string | undefined) => c !== undefined && c >= "\ud800" && c <= "\udbff";
const isLowSurrogate = (c: string | undefined) => c !== undefined && c >= "\udc00" && c <= "\udfff";

// Not /[ \t\r]+$/: that is quadratic on a line of many blanks, and this is the web
// server's only thread reading what a student's program printed.
function trimLineEnd(line: string): string {
  let end = line.length;
  while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t" || line[end - 1] === "\r")) end--;
  return line.slice(0, end);
}
