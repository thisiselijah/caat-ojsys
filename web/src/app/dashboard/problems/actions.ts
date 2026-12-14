"use server";

import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { isForeignKeyViolation } from "@/db/errors";
import { assignmentProblems, problems, submissions } from "@/db/schema";
import { isTeacher, requireProblemStaff, requireStaff } from "@/lib/auth";
import { checkTikz } from "@/lib/tikz";
import {
  deleteAllSubmissions,
  deleteDisposableSubmissions,
  HAS_SUBMISSIONS,
  hasKeptSubmissions,
  TEACHER_ONLY,
} from "@/lib/deletion";
import type { DeleteResult } from "@/components/delete-button";
import { DESCRIPTION_MAX, MEMORY_LIMIT_MB, TIME_LIMIT_MS, TITLE_MAX } from "./constants";
const isId = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;

// ── Create (editing and test cases: the workbench, (workbench)/dashboard/problems/[id]/actions.ts) ──────────────────────────────────────────────

/** A field of the new-problem form, for an error about it. */
export type ProblemField = "title" | "timeLimitMs" | "memoryLimitMb" | "description";

export type ProblemFormState =
  | {
      status: "error";
      message: string;
      field?: ProblemField;
      title: string;
      description: string;
      timeLimitMs: string;
      memoryLimitMb: string;
    }
  | undefined;

type ParsedProblem =
  | { ok: true; values: { title: string; description: string; timeLimitMs: number; memoryLimitKb: number } }
  | { ok: false; state: ProblemFormState };

async function parseProblem(formData: FormData): Promise<ParsedProblem> {
  const title = String(formData.get("title") ?? "").trim();
  // Keep the Markdown as typed apart from trailing whitespace; normalize CRLF.
  const description = String(formData.get("description") ?? "").replace(/\r\n/g, "\n").trimEnd();
  const timeLimitMs = String(formData.get("timeLimitMs") ?? "").trim();
  const memoryLimitMb = String(formData.get("memoryLimitMb") ?? "").trim();
  const fail = (field: ProblemField, message: string): ParsedProblem => ({
    ok: false,
    state: { status: "error", message, field, title, description, timeLimitMs, memoryLimitMb },
  });

  // In the order of the form. PostgreSQL text can't hold NUL: refused here instead of failing the insert.
  if (title.length < 1 || title.length > TITLE_MAX) return fail("title", `題目名稱長度需為 1–${TITLE_MAX} 字`);
  if (title.includes("\0")) return fail("title", "題目名稱不能包含 NUL 字元");
  const time = Number(timeLimitMs);
  if (!Number.isInteger(time) || time < TIME_LIMIT_MS.min || time > TIME_LIMIT_MS.max) {
    return fail("timeLimitMs", `時間限制需為 ${TIME_LIMIT_MS.min}–${TIME_LIMIT_MS.max} ms 的整數`);
  }
  const memory = Number(memoryLimitMb);
  if (!Number.isInteger(memory) || memory < MEMORY_LIMIT_MB.min || memory > MEMORY_LIMIT_MB.max) {
    return fail("memoryLimitMb", `記憶體限制需為 ${MEMORY_LIMIT_MB.min}–${MEMORY_LIMIT_MB.max} MB 的整數`);
  }
  if (description.length > DESCRIPTION_MAX) return fail("description", `題目敘述最多 ${DESCRIPTION_MAX} 字`);
  if (description.includes("\0")) return fail("description", "題目敘述不能包含 NUL 字元");
  const tikz = await checkTikz(description);
  if (tikz) return fail("description", tikz);
  return { ok: true, values: { title, description, timeLimitMs: time, memoryLimitKb: memory * 1024 } };
}

/** Creates the problem, then opens its editor page (test cases, reference answer…). */
export async function createProblem(_prev: ProblemFormState, formData: FormData): Promise<ProblemFormState> {
  const user = await requireStaff();
  const parsed = await parseProblem(formData);
  if (!parsed.ok) return parsed.state;

  const [created] = await db
    .insert(problems)
    .values({ ...parsed.values, createdBy: user.id })
    .returning({ id: problems.id });

  redirect(`/dashboard/problems/${created.id}`);
}

/**
 * Bound: `deleteProblem.bind(null, problemId)`. Goes back to the bank on success.
 * A teacher's delete takes everything with it: the problem leaves every assignment,
 * and every submission to it goes. A TA's only deletes what nobody has used: not in
 * an assignment, no student's submission.
 */
export async function deleteProblem(problemId: number): Promise<DeleteResult> {
  const user = await requireProblemStaff(problemId);
  // Bound arguments come back from the client, so don't trust their type.
  if (!isId(problemId)) return { error: "參數錯誤" };
  const teacher = isTeacher(user);

  try {
    const refused = await db.transaction(async (tx): Promise<string | null> => {
      // FOR UPDATE: a submission or an assignment taking it up meanwhile waits, then finds it gone.
      await tx.select({ id: problems.id }).from(problems).where(eq(problems.id, problemId)).for("update");
      if (teacher) {
        await deleteAllSubmissions(tx, submissions.problemId, problemId);
        await tx.delete(assignmentProblems).where(eq(assignmentProblems.problemId, problemId));
      } else {
        if (await hasKeptSubmissions(tx, submissions.problemId, problemId)) return TEACHER_ONLY;
        const [usage] = await tx
          .select({ id: assignmentProblems.assignmentId })
          .from(assignmentProblems)
          .where(eq(assignmentProblems.problemId, problemId))
          .limit(1);
        if (usage) return "此題目仍被作業使用，請先從作業中移除後再刪除";
        await deleteDisposableSubmissions(tx, submissions.problemId, problemId);
      }
      // Test cases and languages go with it (ON DELETE CASCADE).
      await tx.delete(problems).where(eq(problems.id, problemId));
      return null;
    });
    if (refused) return { error: refused };
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: `此題目${HAS_SUBMISSIONS}` };
    throw err;
  }

  redirect("/dashboard/problems");
}
