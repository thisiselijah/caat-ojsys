"use server";

import { refresh } from "next/cache";
import { and, count, eq, inArray, isNotNull, isNull, notInArray, or, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { problems, submissionResults, submissions, testcases, type Problem, type ProblemMode } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import type { DeleteResult } from "@/components/delete-button";
import { MAX_SOURCE_BYTES } from "@/lib/languages";
import { INCLUDES_SOLUTION } from "@/lib/problem-templates";
import { MAX_QUEUED_PER_USER } from "@/lib/verdicts";
import {
  DESCRIPTION_MAX,
  MEMORY_LIMIT_MB,
  TESTCASE_MAX_BYTES,
  TESTCASES_MAX,
  TIME_LIMIT_MS,
  TITLE_MAX,
} from "@/app/dashboard/problems/constants";
import { readSide } from "./testcase-input";
import { fieldLabels, toFields, type Edits, type Field, type Fields } from "./fields";

const utf8Length = (s: string) => Buffer.byteLength(s, "utf8");

// Arguments come from the client: every one of them is re-checked.
const isId = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// ── Save ────────────────────────────────────────────────────────────────────

export type SaveResult =
  | { ok: false; error: string }
  | { ok: true; saved: Partial<Fields>; checkError: string | null };

function validate(f: Fields, changed: Set<Field>): string | null {
  for (const key of changed) {
    if (f[key].includes("\0")) return `${fieldLabels[key]}不能包含 NUL 字元`;
  }
  if (f.title.length < 1 || f.title.length > TITLE_MAX) return `題目名稱長度需為 1–${TITLE_MAX} 字`;
  if (f.description.length > DESCRIPTION_MAX) return `題目敘述最多 ${DESCRIPTION_MAX} 字`;
  const time = Number(f.timeLimitMs);
  if (changed.has("timeLimitMs") && (!Number.isInteger(time) || time < TIME_LIMIT_MS.min || time > TIME_LIMIT_MS.max)) {
    return `時間限制需為 ${TIME_LIMIT_MS.min}–${TIME_LIMIT_MS.max} ms 的整數`;
  }
  const memory = Number(f.memoryLimitMb);
  if (
    changed.has("memoryLimitMb") &&
    (!Number.isInteger(memory) || memory < MEMORY_LIMIT_MB.min || memory > MEMORY_LIMIT_MB.max)
  ) {
    return `記憶體限制需為 ${MEMORY_LIMIT_MB.min}–${MEMORY_LIMIT_MB.max} MB 的整數`;
  }
  for (const key of ["starterCode", "driverCode", "referenceCode"] as const) {
    if (Buffer.byteLength(f[key], "utf8") > MAX_SOURCE_BYTES) {
      return `${fieldLabels[key]}最多 ${MAX_SOURCE_BYTES / 1024} KB`;
    }
  }
  if (f.mode !== "program" && f.mode !== "function") return "題型不正確";
  if (f.mode === "function") {
    if (!f.starterCode.trim()) return "函式題需要學生起始碼（函式簽名）";
    if (!INCLUDES_SOLUTION.test(f.driverCode)) return 'Judge main 需要有一行 #include "solution.cpp"';
  }
  return null;
}

function normalize(key: Field, value: string): string {
  const s = value.replace(/\r\n/g, "\n");
  if (key === "title") return s.trim();
  if (key === "description") return s.trimEnd();
  if (key === "timeLimitMs" || key === "memoryLimitMb") return s.trim();
  return s.trim() === "" ? "" : s;
}

/**
 * Saves only the edited fields, each only if it still is what the edit started
 * from; with `verify`, also queues a check of what is then stored.
 */
export async function saveWorkbench(problemId: number, edits: Edits, verify: boolean): Promise<SaveResult> {
  const user = await requireStaff();
  if (!isId(problemId) || typeof edits !== "object" || edits === null) return { ok: false, error: "參數錯誤" };
  const entries = Object.entries(edits) as [Field, { from: string; to: string }][];
  for (const [key, edit] of entries) {
    if (!Object.hasOwn(fieldLabels, key) || typeof edit?.from !== "string" || typeof edit?.to !== "string") {
      return { ok: false, error: "參數錯誤" };
    }
  }

  const result = await db.transaction(async (tx): Promise<SaveResult> => {
    const problem = await lockProblem(tx, problemId);
    if (!problem) return { ok: false, error: "題目不存在，可能已被刪除" };

    const next = toFields(problem);
    const saved: Partial<Fields> = {};
    const conflicts: string[] = [];
    for (const [key, { from, to }] of entries) {
      const value = normalize(key, to);
      if (next[key] !== from && next[key] !== value) conflicts.push(fieldLabels[key]);
      saved[key] = value;
    }
    if (conflicts.length > 0) {
      return { ok: false, error: `${conflicts.join("、")}已被其他人修改，沒有儲存。請先複製你的內容再重新整理` };
    }
    Object.assign(next, saved);
    const changed = new Set(entries.map(([key]) => key));
    const error = validate(next, changed);
    if (error) return { ok: false, error };

    if (changed.size > 0) {
      const set: Partial<Problem> = {};
      if (changed.has("title")) set.title = next.title;
      if (changed.has("description")) set.description = next.description;
      if (changed.has("timeLimitMs")) set.timeLimitMs = Number(next.timeLimitMs);
      if (changed.has("memoryLimitMb")) set.memoryLimitKb = Number(next.memoryLimitMb) * 1024;
      if (changed.has("mode")) set.mode = next.mode as ProblemMode;
      if (changed.has("starterCode")) set.starterCode = next.starterCode || null;
      if (changed.has("driverCode")) set.driverCode = next.driverCode || null;
      if (changed.has("referenceCode")) {
        set.referenceCode = next.referenceCode || null;
        set.referenceLanguage = next.referenceCode ? "cpp" : null;
      }
      await tx.update(problems).set(set).where(eq(problems.id, problemId));
    }
    return { ok: true, saved, checkError: verify ? await queueCheck(tx, problemId, user.id) : null };
  });

  if (result.ok) refresh();
  return result;
}

// ── Checks ──────────────────────────────────────────────────────────────────

async function lockProblem(tx: Tx, problemId: number) {
  const [problem] = await tx.select().from(problems).where(eq(problems.id, problemId)).limit(1).for("no key update");
  return problem;
}

/** Queues the stored reference at the current revision. Returns why not, if not. */
async function queueCheck(tx: Tx, problemId: number, userId: number): Promise<string | null> {
  // Read again: writes earlier in the transaction bump the revision.
  const problem = await lockProblem(tx, problemId);
  if (!problem?.referenceCode) return "還沒有參考解，無法驗證";

  const queued = await tx
    .select({ revision: submissions.checkRevision, problemId: submissions.problemId })
    .from(submissions)
    .where(and(isNotNull(submissions.checkRevision), inArray(submissions.verdict, ["PENDING", "JUDGING"]),
      or(eq(submissions.problemId, problemId), eq(submissions.userId, userId))));
  if (queued.some((q) => q.problemId === problemId && q.revision === problem.judgeRevision)) return null;
  if (queued.length >= MAX_QUEUED_PER_USER) return "還有驗證在等待 Judge，請稍候";

  // Checks keep outputs, so don't let them pile up. The last pass at this revision
  // stays: the worker relies on it while the new one runs.
  await tx.delete(submissions).where(
    and(
      eq(submissions.problemId, problemId),
      isNotNull(submissions.checkRevision),
      notInArray(submissions.verdict, ["PENDING", "JUDGING"]),
      or(
        ne(submissions.checkRevision, problem.judgeRevision),
        ne(submissions.verdict, "AC"),
        sql`${submissions.score} IS DISTINCT FROM 100`,
      ),
    ),
  );
  await tx.insert(submissions).values({
    userId,
    problemId,
    language: "cpp",
    code: problem.referenceCode,
    checkRevision: problem.judgeRevision,
  });
  return null;
}

export type SimpleResult = { error: string } | { message: string };

/**
 * Stores the reference's outputs as the answers of cases that have none, as
 * picked by the staff from a check, and checks again.
 */
export async function acceptAnswers(problemId: number, checkId: number, testcaseIds: number[]): Promise<SimpleResult> {
  const user = await requireStaff();
  if (!isId(problemId) || !isId(checkId) || !Array.isArray(testcaseIds)) return { error: "參數錯誤" };
  if (testcaseIds.length === 0 || testcaseIds.length > TESTCASES_MAX || !testcaseIds.every(isId)) {
    return { error: "請選擇要填入的答案" };
  }

  const result = await db.transaction(async (tx): Promise<SimpleResult> => {
    const problem = await lockProblem(tx, problemId);
    if (!problem) return { error: "題目不存在，可能已被刪除" };
    const [run] = await tx
      .select({ revision: submissions.checkRevision })
      .from(submissions)
      .where(and(eq(submissions.id, checkId), eq(submissions.problemId, problemId)));
    if (!run || run.revision !== problem.judgeRevision) return { error: "題目在驗證之後改過了，請重新驗證" };

    const filled = await tx
      .update(testcases)
      .set({ output: sql`${submissionResults.actualOutput}` })
      .from(submissionResults)
      .where(
        and(
          eq(submissionResults.submissionId, checkId),
          eq(submissionResults.testcaseId, testcases.id),
          isNull(submissionResults.verdict),
          isNotNull(submissionResults.actualOutput),
          eq(testcases.problemId, problemId),
          isNull(testcases.output),
          inArray(testcases.id, testcaseIds),
        ),
      )
      .returning({ id: testcases.id });
    if (filled.length === 0) return { error: "沒有可以填入的答案" };
    const error = await queueCheck(tx, problemId, user.id);
    return { message: `已填入 ${filled.length} 筆答案，${error ?? "重新驗證中"}` };
  });
  refresh();
  return result;
}

/** The whole output of a case in a check, to look at before accepting it. */
export async function loadCheckOutput(problemId: number, checkId: number, position: number): Promise<string | null> {
  await requireStaff();
  if (!isId(problemId) || !isId(checkId) || !isId(position)) return null;
  const [row] = await db
    .select({ output: submissionResults.actualOutput })
    .from(submissionResults)
    .innerJoin(submissions, eq(submissions.id, submissionResults.submissionId))
    .where(
      and(
        eq(submissions.id, checkId),
        eq(submissions.problemId, problemId),
        isNotNull(submissions.checkRevision),
        eq(submissionResults.position, position),
      ),
    );
  return row?.output ?? null;
}

// ── Editing a test case ─────────────────────────────────────────────────────

const versionSql = sql<string>`md5(${testcases.input}) || coalesce(md5(${testcases.output}), '-')`;

export async function loadTestcase(problemId: number, testcaseId: number) {
  await requireStaff();
  if (!isId(problemId) || !isId(testcaseId)) return null;
  const [row] = await db
    .select({ input: testcases.input, output: testcases.output, version: versionSql })
    .from(testcases)
    .where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
  return row ?? null;
}

export async function updateTestcase(
  problemId: number,
  testcaseId: number,
  version: string,
  formData: FormData,
): Promise<SimpleResult> {
  await requireStaff();
  if (!isId(problemId) || !isId(testcaseId) || typeof version !== "string") return { error: "參數錯誤" };
  const input = await readSide(formData, "input");
  if (typeof input !== "string") return input;
  const output = await readSide(formData, "output");
  if (typeof output !== "string") return output;
  if (input.includes("\0") || output.includes("\0")) return { error: "測資不能包含 NUL 字元" };
  if ([input, output].some((s) => Buffer.byteLength(s, "utf8") > TESTCASE_MAX_BYTES)) {
    return { error: "輸入與輸出各自最多 3 MB" };
  }

  const result = await db.transaction(async (tx): Promise<SimpleResult> => {
    // Problem first, like every other writer here: the trigger updates it too.
    if (!(await lockProblem(tx, problemId))) return { error: "題目不存在，可能已被刪除" };
    const [current] = await tx
      .select({ output: testcases.output, version: versionSql })
      .from(testcases)
      .where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
    if (!current || current.version !== version) return { error: "這筆測資已被其他人修改或刪除，沒有儲存" };

    // Blank = no answer, unless the answer already is an empty output left as it was.
    const answer = output.trim() === "" && output !== current.output ? null : output;
    await tx.update(testcases).set({ input, output: answer }).where(eq(testcases.id, testcaseId));
    const [{ n }] = await tx
      .select({ n: count() })
      .from(testcases)
      .where(and(eq(testcases.problemId, problemId), isNull(testcases.output)));
    return { message: n > 0 ? `已儲存，${n} 筆測資還沒有答案` : "已儲存" };
  });
  refresh();
  return result;
}

// ── Test cases ──────────────────────────────────────────────────────────────

export type TestcaseFormState =
  | { status: "error"; message: string; input: string; output: string; isSample: boolean }
  | { status: "success"; message: string }
  | undefined;

/** Bound: `addTestcase.bind(null, problemId)`. Appended after the last case. */
export async function addTestcase(
  problemId: number,
  _prev: TestcaseFormState,
  formData: FormData,
): Promise<TestcaseFormState> {
  await requireStaff();

  const rawInput = String(formData.get("input") ?? "");
  const rawOutput = String(formData.get("output") ?? "");
  const isSample = formData.get("isSample") === "on";
  const fail = (message: string) =>
    ({ status: "error" as const, message, input: rawInput, output: rawOutput, isSample });

  if (!isId(problemId)) return fail("參數錯誤");
  const input = await readSide(formData, "input");
  if (typeof input !== "string") return fail(input.error);
  const output = await readSide(formData, "output");
  if (typeof output !== "string") return fail(output.error);
  if (utf8Length(input) > TESTCASE_MAX_BYTES || utf8Length(output) > TESTCASE_MAX_BYTES) {
    return fail("輸入與輸出各自最多 3 MB");
  }

  // Under the problem's lock, as every test case change: two adds at once can't both
  // pass the limit or take the same position.
  const added = await db.transaction(async (tx) => {
    if (!(await lockProblem(tx, problemId))) return "題目不存在，可能已被刪除";
    const [{ n, last }] = await tx
      .select({ n: count(), last: sql<number>`coalesce(max(${testcases.position}), 0)::int` })
      .from(testcases)
      .where(eq(testcases.problemId, problemId));
    if (n >= TESTCASES_MAX) return `每題最多 ${TESTCASES_MAX} 筆測資`;
    await tx.insert(testcases).values({
      problemId,
      input,
      // Blank = no answer yet: filled from a check of the reference.
      output: output.trim() === "" ? null : output,
      isSample,
      position: last + 1,
    });
    return n + 1;
  });
  if (typeof added === "string") return fail(added);

  refresh();
  return { status: "success", message: `已新增第 ${added} 筆測資` };
}

/** Bound: `deleteTestcase.bind(null, problemId, testcaseId)`. */
export async function deleteTestcase(problemId: number, testcaseId: number): Promise<DeleteResult> {
  await requireStaff();
  if (!isId(problemId) || !isId(testcaseId)) return { error: "參數錯誤" };
  await db.transaction(async (tx) => {
    // Problem first: the revision trigger updates it.
    await lockProblem(tx, problemId);
    await tx.delete(testcases).where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
  });
  refresh();
  return undefined;
}

/**
 * Bound: `setSample.bind(null, problemId, testcaseId, sample)`. Samples are shown to students.
 * Sets the value the button asked for rather than flipping it: a stale tab's
 * 「取消」 must never publish a case someone else has hidden meanwhile
 * (verification/sample_toggle.py checks both against every interleaving).
 */
export async function setSample(problemId: number, testcaseId: number, sample: boolean): Promise<DeleteResult> {
  await requireStaff();
  if (!isId(problemId) || !isId(testcaseId) || typeof sample !== "boolean") return { error: "參數錯誤" };
  await db
    .update(testcases)
    .set({ isSample: sample })
    .where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
  refresh();
  return undefined;
}
