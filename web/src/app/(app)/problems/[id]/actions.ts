"use server";

import { and, count, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { isForeignKeyViolation } from "@/db/errors";
import { problems, submissions } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { isLanguageId, languageNames, MAX_SOURCE_BYTES } from "@/lib/languages";
import { problemLanguageListSql } from "@/lib/problem-languages";
import { getSubmitTargets } from "@/lib/submissions";
import { MAX_QUEUED_PER_USER, SUBMIT_COOLDOWN_SECONDS } from "@/lib/verdicts";
import { allowedHere, examLock } from "@/lib/exam";

/** `ref`: the new submission's public reference (no id: it tells how many there are). */
export type SubmitResult = { ok: true; ref: string } | { ok: false; error: string };

/**
 * Queues a submission for judging (the judge worker picks it up via NOTIFY).
 * Called from the editor with plain values, so every field is re-validated.
 * `assignmentId` null = practice, staff only (teachers, and TAs of any course).
 */
export async function submitSolution(input: {
  problemId: unknown;
  assignmentId: unknown;
  language: unknown;
  code: unknown;
}): Promise<SubmitResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "請先登入" };

  const { problemId, assignmentId, language, code } = input;
  if (!Number.isInteger(problemId) || (problemId as number) <= 0) return { ok: false, error: "參數錯誤" };
  if (assignmentId !== null && !Number.isInteger(assignmentId)) return { ok: false, error: "參數錯誤" };
  if (!isLanguageId(language)) return { ok: false, error: "不支援的語言" };
  if (typeof code !== "string" || code.trim() === "") return { ok: false, error: "程式碼是空的" };
  const source = code.replace(/\r\n/g, "\n");
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) {
    return { ok: false, error: `程式碼超過 ${MAX_SOURCE_BYTES / 1024} KB` };
  }

  // A function problem only in the languages it has a driver for.
  const [problem] = await db
    .select({ languages: problemLanguageListSql })
    .from(problems)
    .where(eq(problems.id, problemId as number));
  if (problem && !problem.languages.includes(language)) {
    return { ok: false, error: `這題只能用 ${languageNames(problem.languages)}` };
  }

  // Where may this user submit this problem?
  const { targets, practice } = await getSubmitTargets(user, problemId as number);
  if (assignmentId === null) {
    if (!practice) return { ok: false, error: "請選擇要提交的作業" };
  } else {
    const target = targets.find((t) => t.assignmentId === assignmentId);
    if (!target) return { ok: false, error: "你不能提交到這份作業" };
    if (target.status === "upcoming") return { ok: false, error: "作業尚未開始" };
    if (target.status === "ended") return { ok: false, error: "作業已截止" };
    if (!target.languages.includes(language)) {
      return { ok: false, error: `這份作業只接受 ${languageNames(target.languages)}` };
    }
  }

  // During an exam: only to the exam, and only from where it may be taken (src/lib/exam.ts).
  const lock = await examLock(user.id);
  if (lock) {
    if (assignmentId === null || !lock.exams.some((e) => e.id === assignmentId)) {
      return { ok: false, error: "考試期間只能提交這場考試的題目" };
    }
    if (!allowedHere(lock, assignmentId as number)) return { ok: false, error: "這場考試只能在指定的考場電腦作答" };
  }

  // Throttle: a short cooldown (not for practice), and a cap on submissions still waiting.
  if (assignmentId !== null) {
    const [{ recent }] = await db
      .select({ recent: count() })
      .from(submissions)
      .where(
        and(
          eq(submissions.userId, user.id),
          isNull(submissions.checkRevision),
          eq(submissions.practice, false),
          gt(submissions.createdAt, sql`now() - make_interval(secs => ${SUBMIT_COOLDOWN_SECONDS})`),
        ),
      );
    if (recent > 0) return { ok: false, error: `提交太頻繁，請 ${SUBMIT_COOLDOWN_SECONDS} 秒後再試` };
  }
  const [{ queued }] = await db
    .select({ queued: count() })
    .from(submissions)
    .where(
      and(
        eq(submissions.userId, user.id),
        isNull(submissions.checkRevision),
        inArray(submissions.verdict, ["PENDING", "JUDGING"]),
      ),
    );
  if (queued >= MAX_QUEUED_PER_USER) return { ok: false, error: "還有提交在等待 Judge，請稍候" };

  try {
    const [created] = await db
      .insert(submissions)
      .values({
        userId: user.id,
        problemId: problemId as number,
        assignmentId: assignmentId as number | null,
        practice: assignmentId === null,
        language,
        code: source,
      })
      .returning({ ref: submissions.ref });
    return { ok: true, ref: created.ref };
  } catch (err) {
    if (isForeignKeyViolation(err)) return { ok: false, error: "題目或作業不存在" };
    throw err;
  }
}
