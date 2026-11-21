"use server";

import { refresh } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { isForeignKeyViolation, isUniqueViolation } from "@/db/errors";
import { assignmentKindEnum, assignmentProblems, assignments, type AssignmentKind } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import type { DeleteResult } from "@/components/delete-button";
import { DESCRIPTION_MAX, SCORE_MAX, TITLE_MAX, kindLabels, parseTaipeiInput } from "@/lib/assignments";

// ── Assignments ─────────────────────────────────────────────────────────────

export type CreateAssignmentState =
  | {
      status: "error";
      message: string;
      kind: string;
      title: string;
      description: string;
      startsAt: string;
      endsAt: string;
    }
  | { status: "success"; message: string }
  | undefined;

/** Bound with the course id: `createAssignment.bind(null, courseId)`. */
export async function createAssignment(
  courseId: number,
  _prev: CreateAssignmentState,
  formData: FormData,
): Promise<CreateAssignmentState> {
  const user = await requireStaff();

  const kind = String(formData.get("kind") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").replace(/\r\n/g, "\n").trimEnd();
  const startsAt = String(formData.get("startsAt") ?? "");
  const endsAt = String(formData.get("endsAt") ?? "");
  const fail = (message: string) =>
    ({ status: "error" as const, message, kind, title, description, startsAt, endsAt });

  // Bound arguments come back from the client, so don't trust their type.
  if (!Number.isInteger(courseId)) return fail("參數錯誤");
  if (!(assignmentKindEnum.enumValues as readonly string[]).includes(kind)) return fail("類型不正確");
  if (title.length < 1 || title.length > TITLE_MAX) return fail(`名稱長度需為 1–${TITLE_MAX} 字`);
  if (description.length > DESCRIPTION_MAX) return fail(`說明最多 ${DESCRIPTION_MAX} 字`);
  const start = parseTaipeiInput(startsAt);
  if (!start) return fail("開始時間格式不正確");
  const end = parseTaipeiInput(endsAt);
  if (!end) return fail("截止時間格式不正確");
  if (end <= start) return fail("截止時間必須晚於開始時間");

  try {
    await db.insert(assignments).values({
      courseId,
      kind: kind as AssignmentKind,
      title,
      description,
      startsAt: start,
      endsAt: end,
      createdBy: user.id,
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) return fail("課程不存在，可能已被刪除");
    throw err;
  }

  refresh();
  return { status: "success", message: `已建立${kindLabels[kind as AssignmentKind]}「${title}」` };
}

/** Bound: `deleteAssignment.bind(null, courseId, assignmentId)`. */
export async function deleteAssignment(courseId: number, assignmentId: number): Promise<DeleteResult> {
  await requireStaff();
  if (!Number.isInteger(courseId) || !Number.isInteger(assignmentId)) return { error: "參數錯誤" };

  // assignment_problems rows are removed by ON DELETE CASCADE; problems stay in the bank.
  await db
    .delete(assignments)
    .where(and(eq(assignments.id, assignmentId), eq(assignments.courseId, courseId)));

  refresh();
  return undefined;
}

// ── Problems of an assignment ───────────────────────────────────────────────

export type AddProblemState =
  | { status: "error"; message: string; problemId: string; score: string }
  | { status: "success"; message: string }
  | undefined;

/** Bound with the assignment id: `addAssignmentProblem.bind(null, assignmentId)`. */
export async function addAssignmentProblem(
  assignmentId: number,
  _prev: AddProblemState,
  formData: FormData,
): Promise<AddProblemState> {
  await requireStaff();

  const problemIdRaw = String(formData.get("problemId") ?? "");
  const scoreRaw = String(formData.get("score") ?? "").trim();
  const fail = (message: string) =>
    ({ status: "error" as const, message, problemId: problemIdRaw, score: scoreRaw });

  if (!Number.isInteger(assignmentId)) return fail("參數錯誤");
  const problemId = Number(problemIdRaw);
  if (!problemIdRaw || !Number.isInteger(problemId)) return fail("請選擇題目");
  const score = Number(scoreRaw);
  if (!scoreRaw || !Number.isInteger(score) || score < 0 || score > SCORE_MAX) {
    return fail(`配分需為 0–${SCORE_MAX} 的整數`);
  }

  try {
    await db.insert(assignmentProblems).values({
      assignmentId,
      problemId,
      // Append after the current last problem.
      position: sql`(SELECT coalesce(max(${assignmentProblems.position}), 0) + 1 FROM ${assignmentProblems} WHERE ${assignmentProblems.assignmentId} = ${assignmentId})`,
      score,
    });
  } catch (err) {
    if (isUniqueViolation(err)) return fail("這題已經在此作業中");
    if (isForeignKeyViolation(err)) return fail("題目或作業不存在，可能已被刪除");
    throw err;
  }

  refresh();
  return { status: "success", message: `已加入題目 #${problemId}` };
}

/** Bound: `removeAssignmentProblem.bind(null, assignmentId, problemId)`. */
export async function removeAssignmentProblem(
  assignmentId: number,
  problemId: number,
): Promise<DeleteResult> {
  await requireStaff();
  if (!Number.isInteger(assignmentId) || !Number.isInteger(problemId)) return { error: "參數錯誤" };

  // Only the link is removed; the problem stays in the bank.
  await db
    .delete(assignmentProblems)
    .where(
      and(eq(assignmentProblems.assignmentId, assignmentId), eq(assignmentProblems.problemId, problemId)),
    );

  refresh();
  return undefined;
}
