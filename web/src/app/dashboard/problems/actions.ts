"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { and, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { isForeignKeyViolation } from "@/db/errors";
import { problems, testcases } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import { isLanguageId, MAX_SOURCE_BYTES } from "@/lib/languages";
import type { DeleteResult } from "@/components/delete-button";
import {
  DESCRIPTION_MAX,
  MEMORY_LIMIT_MB,
  TESTCASE_MAX_BYTES,
  TESTCASES_MAX,
  TIME_LIMIT_MS,
  TITLE_MAX,
} from "./constants";

const utf8Length = (s: string) => Buffer.byteLength(s, "utf8");
const isId = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;

// ── Basic info (create / edit) ──────────────────────────────────────────────

export type ProblemFormState =
  | {
      status: "error";
      message: string;
      title: string;
      description: string;
      timeLimitMs: string;
      memoryLimitMb: string;
    }
  | { status: "success"; message: string }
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

/** Bound: `updateProblem.bind(null, problemId)`. */
export async function updateProblem(
  problemId: number,
  _prev: ProblemFormState,
  formData: FormData,
): Promise<ProblemFormState> {
  await requireStaff();
  const parsed = parseProblem(formData);
  if (!parsed.ok) return parsed.state;
  // Keep what the user typed if the save can't happen.
  const fail = (message: string): ProblemFormState => ({
    status: "error",
    message,
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    timeLimitMs: String(formData.get("timeLimitMs") ?? ""),
    memoryLimitMb: String(formData.get("memoryLimitMb") ?? ""),
  });
  if (!isId(problemId)) return fail("參數錯誤");

  const updated = await db
    .update(problems)
    .set(parsed.values)
    .where(eq(problems.id, problemId))
    .returning({ id: problems.id });
  if (updated.length === 0) return fail("題目不存在，可能已被刪除");

  refresh();
  return { status: "success", message: "已儲存" };
}

/** Bound: `deleteProblem.bind(null, problemId)`. Goes back to the bank on success. */
export async function deleteProblem(problemId: number): Promise<DeleteResult> {
  await requireStaff();
  // Bound arguments come back from the client, so don't trust their type.
  if (!isId(problemId)) return { error: "參數錯誤" };

  try {
    // Test cases go with it (ON DELETE CASCADE).
    await db.delete(problems).where(eq(problems.id, problemId));
  } catch (err) {
    // assignment_problems.problem_id is ON DELETE RESTRICT.
    if (isForeignKeyViolation(err)) return { error: "此題目仍被作業使用，請先從作業中移除後再刪除" };
    throw err;
  }

  redirect("/dashboard/problems");
}

// ── Test cases ──────────────────────────────────────────────────────────────

export type TestcaseFormState =
  | { status: "error"; message: string; input: string; output: string; isSample: boolean }
  | { status: "success"; message: string }
  | undefined;

/**
 * One side of a test case: an uploaded file wins over the textarea. Text is
 * kept as-is except CRLF → LF (files saved on Windows); files must be UTF-8.
 */
async function readSide(formData: FormData, name: "input" | "output"): Promise<string | { error: string }> {
  const file = formData.get(`${name}File`);
  if (file instanceof File && file.size > 0) {
    if (file.size > TESTCASE_MAX_BYTES) return { error: `${name === "input" ? "輸入" : "輸出"}檔超過 3 MB` };
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      return text.replace(/\r\n/g, "\n");
    } catch {
      return { error: `${name === "input" ? "輸入" : "輸出"}檔不是 UTF-8 文字檔` };
    }
  }
  return String(formData.get(name) ?? "").replace(/\r\n/g, "\n");
}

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
  if (output.trim() === "") return fail("輸出不能是空的");
  if (utf8Length(input) > TESTCASE_MAX_BYTES || utf8Length(output) > TESTCASE_MAX_BYTES) {
    return fail("輸入與輸出各自最多 3 MB");
  }

  const [{ n }] = await db.select({ n: count() }).from(testcases).where(eq(testcases.problemId, problemId));
  if (n >= TESTCASES_MAX) return fail(`每題最多 ${TESTCASES_MAX} 筆測資`);

  try {
    await db.insert(testcases).values({
      problemId,
      input,
      output,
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
  await db.delete(testcases).where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
  refresh();
  return undefined;
}

/** Bound: `toggleSample.bind(null, problemId, testcaseId)`. Samples are shown to students. */
export async function toggleSample(problemId: number, testcaseId: number): Promise<DeleteResult> {
  await requireStaff();
  if (!isId(problemId) || !isId(testcaseId)) return { error: "參數錯誤" };
  await db
    .update(testcases)
    .set({ isSample: sql`NOT ${testcases.isSample}` })
    .where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
  refresh();
  return undefined;
}

// ── Reference answer ────────────────────────────────────────────────────────

export type ReferenceFormState = { status: "error" | "success"; message: string } | undefined;

/** Bound: `saveReference.bind(null, problemId)`. */
export async function saveReference(
  problemId: number,
  _prev: ReferenceFormState,
  formData: FormData,
): Promise<ReferenceFormState> {
  await requireStaff();
  if (!isId(problemId)) return { status: "error", message: "參數錯誤" };

  const language = String(formData.get("language") ?? "");
  const code = String(formData.get("code") ?? "").replace(/\r\n/g, "\n");
  if (!isLanguageId(language)) return { status: "error", message: "語言不正確" };
  if (code.trim() === "") return { status: "error", message: "程式碼不能是空的" };
  if (utf8Length(code) > MAX_SOURCE_BYTES) {
    return { status: "error", message: `程式碼最多 ${MAX_SOURCE_BYTES / 1024} KB` };
  }

  const updated = await db
    .update(problems)
    .set({ referenceLanguage: language, referenceCode: code })
    .where(eq(problems.id, problemId))
    .returning({ id: problems.id });
  if (updated.length === 0) return { status: "error", message: "題目不存在，可能已被刪除" };

  refresh();
  return { status: "success", message: "已儲存參考解答" };
}

/** Bound: `clearReference.bind(null, problemId)`. */
export async function clearReference(problemId: number): Promise<DeleteResult> {
  await requireStaff();
  if (!isId(problemId)) return { error: "參數錯誤" };
  await db.update(problems).set({ referenceLanguage: null, referenceCode: null }).where(eq(problems.id, problemId));
  refresh();
  return undefined;
}
