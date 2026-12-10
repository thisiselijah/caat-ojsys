"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { and, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { isForeignKeyViolation } from "@/db/errors";
import { assignmentProblems, problems, submissions, testcases } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import { deleteDisposableSubmissions, HAS_SUBMISSIONS } from "@/lib/deletion";
import type { DeleteResult } from "@/components/delete-button";
import {
  DESCRIPTION_MAX,
  MEMORY_LIMIT_MB,
  TESTCASE_MAX_BYTES,
  TESTCASES_MAX,
  TIME_LIMIT_MS,
  TITLE_MAX,
} from "./constants";
import { readSide } from "./testcase-input";

const utf8Length = (s: string) => Buffer.byteLength(s, "utf8");
const isId = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;

// ── Create (editing is in [id]/actions.ts) ──────────────────────────────────────────────

export type ProblemFormState =
  | {
      status: "error";
      message: string;
      title: string;
      description: string;
      timeLimitMs: string;
      memoryLimitMb: string;
    }
  | undefined;

type ParsedProblem =
  | { ok: true; values: { title: string; description: string; timeLimitMs: number; memoryLimitKb: number } }
  | { ok: false; state: ProblemFormState };

function parseProblem(formData: FormData): ParsedProblem {
  const title = String(formData.get("title") ?? "").trim();
  // Keep the Markdown as typed apart from trailing whitespace; normalize CRLF.
  const description = String(formData.get("description") ?? "").replace(/\r\n/g, "\n").trimEnd();
  const timeLimitMs = String(formData.get("timeLimitMs") ?? "").trim();
  const memoryLimitMb = String(formData.get("memoryLimitMb") ?? "").trim();
  const fail = (message: string): ParsedProblem => ({
    ok: false,
    state: { status: "error", message, title, description, timeLimitMs, memoryLimitMb },
  });

  if (title.length < 1 || title.length > TITLE_MAX) return fail(`題目名稱長度需為 1–${TITLE_MAX} 字`);
  if (description.length > DESCRIPTION_MAX) return fail(`題目敘述最多 ${DESCRIPTION_MAX} 字`);
  // PostgreSQL text can't hold NUL: refuse it here instead of failing the insert.
  if (title.includes("\0") || description.includes("\0")) return fail("題目名稱與敘述不能包含 NUL 字元");
  const time = Number(timeLimitMs);
  if (!Number.isInteger(time) || time < TIME_LIMIT_MS.min || time > TIME_LIMIT_MS.max) {
    return fail(`時間限制需為 ${TIME_LIMIT_MS.min}–${TIME_LIMIT_MS.max} ms 的整數`);
  }
  const memory = Number(memoryLimitMb);
  if (!Number.isInteger(memory) || memory < MEMORY_LIMIT_MB.min || memory > MEMORY_LIMIT_MB.max) {
    return fail(`記憶體限制需為 ${MEMORY_LIMIT_MB.min}–${MEMORY_LIMIT_MB.max} MB 的整數`);
  }
  return { ok: true, values: { title, description, timeLimitMs: time, memoryLimitKb: memory * 1024 } };
}

/** Creates the problem, then opens its editor page (test cases, reference answer…). */
export async function createProblem(_prev: ProblemFormState, formData: FormData): Promise<ProblemFormState> {
  const user = await requireStaff();
  const parsed = parseProblem(formData);
  if (!parsed.ok) return parsed.state;

  const [created] = await db
    .insert(problems)
    .values({ ...parsed.values, createdBy: user.id })
    .returning({ id: problems.id });

  redirect(`/dashboard/problems/${created.id}`);
}

/** Bound: `deleteProblem.bind(null, problemId)`. Goes back to the bank on success. */
export async function deleteProblem(problemId: number): Promise<DeleteResult> {
  await requireStaff();
  // Bound arguments come back from the client, so don't trust their type.
  if (!isId(problemId)) return { error: "參數錯誤" };

  try {
    const inUse = await db.transaction(async (tx) => {
      await tx.select({ id: problems.id }).from(problems).where(eq(problems.id, problemId)).for("update");
      const [usage] = await tx
        .select({ id: assignmentProblems.assignmentId })
        .from(assignmentProblems)
        .where(eq(assignmentProblems.problemId, problemId))
        .limit(1);
      if (usage) return true;
      await deleteDisposableSubmissions(tx, submissions.problemId, problemId);
      // Test cases go with it (ON DELETE CASCADE).
      await tx.delete(problems).where(eq(problems.id, problemId));
      return false;
    });
    if (inUse) return { error: "此題目仍被作業使用，請先從作業中移除後再刪除" };
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: `此題目${HAS_SUBMISSIONS}` };
    throw err;
  }

  redirect("/dashboard/problems");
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

  const [{ n }] = await db.select({ n: count() }).from(testcases).where(eq(testcases.problemId, problemId));
  if (n >= TESTCASES_MAX) return fail(`每題最多 ${TESTCASES_MAX} 筆測資`);

  try {
    await db.insert(testcases).values({
      problemId,
      input,
      // Blank = no answer yet: filled from a check of the reference.
      output: output.trim() === "" ? null : output,
      isSample,
      position: sql`(SELECT coalesce(max(${testcases.position}), 0) + 1 FROM ${testcases} WHERE ${testcases.problemId} = ${problemId})`,
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) return fail("題目不存在，可能已被刪除");
    throw err;
  }

  refresh();
  return { status: "success", message: `已新增第 ${n + 1} 筆測資` };
}

/** Bound: `deleteTestcase.bind(null, problemId, testcaseId)`. */
export async function deleteTestcase(problemId: number, testcaseId: number): Promise<DeleteResult> {
  await requireStaff();
  if (!isId(problemId) || !isId(testcaseId)) return { error: "參數錯誤" };
  await db.transaction(async (tx) => {
    // Problem first, as in [id]/actions.ts: the revision trigger updates it.
    await tx.select({ id: problems.id }).from(problems).where(eq(problems.id, problemId)).for("no key update");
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
