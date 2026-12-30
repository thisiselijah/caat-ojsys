"use server";

import { and, count, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { isForeignKeyViolation } from "@/db/errors";
import { problems, submissions, submitKeys } from "@/db/schema";
import { getCurrentUser, isLatestLogin } from "@/lib/auth";
import { isLanguageId, languageNames, MAX_SOURCE_BYTES } from "@/lib/languages";
import { problemLanguageListSql } from "@/lib/problem-languages";
import { getSubmitTargets } from "@/lib/submissions";
import { isFinal, MAX_QUEUED_PER_USER, SUBMIT_COOLDOWN_SECONDS } from "@/lib/verdicts";
import { allowedHere, examLock } from "@/lib/exam";

/** `ref`: the new submission's public reference (no id: it tells how many there are). */
export type SubmitResult = { ok: true; ref: string } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How long an answer is kept for its key; the browser gives up on a press sooner (src/lib/pending-submissions.ts). */
const KEY_KEPT = "1 day";
/** First key of the advisory lock per student (the second is the user id). */
const SUBMIT_LOCK = 1;

type NewSubmission = typeof submissions.$inferInsert;

/**
 * Queues a submission for judging (the judge worker picks it up via NOTIFY).
 * Called from the editor with plain values, so every field is re-validated.
 * `assignmentId` null = practice, staff only (teachers, and TAs of any course).
 *
 * `key`: made by the browser for one press of 提交, which sends it again until it
 * gets an answer (src/components/pending-submissions.tsx). Every request with the
 * key gets the first answer given: the same submission, or the same refusal. So a
 * press makes one submission at most, however often it is sent, and a refusal the
 * student saw stays true (verification/Outage.tla, design "fixed").
 */
export async function submitSolution(input: {
  key: unknown;
  problemId: unknown;
  assignmentId: unknown;
  language: unknown;
  code: unknown;
}): Promise<SubmitResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "請先登入" };
  if (typeof input.key !== "string" || !UUID.test(input.key)) return { ok: false, error: "參數錯誤" };
  const key = input.key.toLowerCase();

  // When the server got this request, by the database's clock. Every check below is as
  // of then, and it is the submission's created_at, which grades compare with the
  // deadline: what came in before the deadline counts, even if the INSERT is a moment
  // later; nothing after it does, an end brought forward included (verification/Deadline.tla).
  const at = await serverTime();

  // Sent before (its answer lost on the way, or another tab sending it too): that answer.
  const earlier = await answerFor(db, key, user.id);
  if (earlier) return earlier;

  const decided = await decide(user, input, at);
  const answer = await record(key, user.id, decided, at);
  await db.delete(submitKeys).where(lt(submitKeys.createdAt, sql`now() - ${KEY_KEPT}::interval`)).catch(() => {});
  return answer;
}

async function serverTime(): Promise<string> {
  const { rows } = await db.execute<{ at: string }>(sql`SELECT now()::text AS at`);
  return rows[0].at;
}

/** What was answered for `key`, if anything (committed). */
async function answerFor(conn: Tx | typeof db, key: string, userId: number): Promise<SubmitResult | null> {
  const [row] = await conn
    .select({ userId: submitKeys.userId, error: submitKeys.error, ref: submissions.ref })
    .from(submitKeys)
    .leftJoin(submissions, eq(submissions.id, submitKeys.submissionId))
    .where(eq(submitKeys.key, key));
  if (!row) return null;
  if (row.userId !== userId) return { ok: false, error: "參數錯誤" };
  if (row.ref) return { ok: true, ref: row.ref };
  return { ok: false, error: row.error ?? "參數錯誤" };
}

/**
 * Records the answer for `key` and, if accepted, the submission, in one transaction.
 * The key's row goes in first: a second request for the key blocks on it until this
 * one commits (then it finds the answer) or rolls back (then it decides itself).
 */
async function record(key: string, userId: number, checked: SubmitResult | NewSubmission, at: string): Promise<SubmitResult> {
  try {
    return await db.transaction(async (tx) => {
      const [mine] = await tx
        .insert(submitKeys)
        .values({ key, userId })
        .onConflictDoNothing()
        .returning({ key: submitKeys.key });
      if (!mine) return (await answerFor(tx, key, userId)) ?? { ok: false, error: "參數錯誤" };
      const decided = "ok" in checked ? checked : ((await throttled(tx, checked)) ?? checked);
      if ("ok" in decided) {
        if (!decided.ok) await tx.update(submitKeys).set({ error: decided.error }).where(eq(submitKeys.key, key));
        return decided;
      }
      const [created] = await tx
        .insert(submissions)
        .values({ ...decided, createdAt: sql`${at}::timestamptz` })
        .returning({ id: submissions.id, ref: submissions.ref });
      await tx.update(submitKeys).set({ submissionId: created.id }).where(eq(submitKeys.key, key));
      return { ok: true, ref: created.ref };
    });
  } catch (err) {
    // Nothing was recorded; a request sent again meets the same missing row.
    if (isForeignKeyViolation(err)) return { ok: false, error: "題目或作業不存在" };
    throw err;
  }
}

/** The checks: a refusal, or the submission to make (if the limits per student allow: throttled()). */
async function decide(
  user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>,
  input: { problemId: unknown; assignmentId: unknown; language: unknown; code: unknown },
  at: string,
): Promise<SubmitResult | NewSubmission> {
  const { problemId, assignmentId, language, code } = input;
  if (!Number.isInteger(problemId) || (problemId as number) <= 0) return { ok: false, error: "參數錯誤" };
  if (assignmentId !== null && !Number.isInteger(assignmentId)) return { ok: false, error: "參數錯誤" };
  if (!isLanguageId(language)) return { ok: false, error: "不支援的語言" };
  if (typeof code !== "string" || code.trim() === "") return { ok: false, error: "程式碼是空的" };
  const source = code.replace(/\r\n/g, "\n");
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) {
    return { ok: false, error: `程式碼超過 ${MAX_SOURCE_BYTES / 1024} KB` };
  }

  // Where may this user submit this problem? Before anything about the problem itself: a
  // refusal must not tell a student about one they can't open (e2e/leaks.test.mjs).
  const { targets, practice } = await getSubmitTargets(user, problemId as number, at);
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

  // A function problem only in the languages it has a driver for.
  const [problem] = await db
    .select({ languages: problemLanguageListSql })
    .from(problems)
    .where(eq(problems.id, problemId as number));
  if (problem && !problem.languages.includes(language)) {
    return { ok: false, error: `這題只能用 ${languageNames(problem.languages)}` };
  }

  // During an exam: only to the exam, only from where it may be taken, and only from the
  // latest login (src/lib/exam.ts), all at `at`.
  const lock = await examLock(user.id, at);
  if (lock) {
    if (!(await isLatestLogin(user.id))) return { ok: false, error: "請先登入" };
    if (assignmentId === null || !lock.exams.some((e) => e.id === assignmentId)) {
      return { ok: false, error: "考試期間只能提交這場考試的題目" };
    }
    if (!allowedHere(lock, assignmentId as number)) return { ok: false, error: "這場考試只能在指定的考場電腦作答" };
  }

  return {
    userId: user.id,
    problemId: problemId as number,
    assignmentId: assignmentId as number | null,
    practice: assignmentId === null,
    language,
    code: source,
  };
}

/**
 * The limits per student, as a refusal: a short cooldown per problem (not for practice),
 * nothing identical to their latest while that one waits, and a cap on submissions still
 * waiting, of all problems together.
 * In the transaction that inserts the submission, holding a lock per student until it
 * commits: requests sent together take turns, and each counts the ones before it
 * (verification/SubmitQueue.tla). Only this part, on `tx`: the rest of decide() would
 * need a second connection while holding this one.
 */
async function throttled(tx: Tx, { userId, problemId, assignmentId, language, code }: NewSubmission): Promise<SubmitResult | null> {
  // A statement of its own: the counts below must see what was committed while it waited.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${SUBMIT_LOCK}, ${userId})`);
  if (assignmentId !== null) {
    const [{ recent }] = await tx
      .select({ recent: count() })
      .from(submissions)
      .where(
        and(
          eq(submissions.userId, userId),
          eq(submissions.problemId, problemId),
          isNull(submissions.checkRevision),
          eq(submissions.practice, false),
          gt(submissions.createdAt, sql`now() - make_interval(secs => ${SUBMIT_COOLDOWN_SECONDS})`),
        ),
      );
    if (recent > 0) return { ok: false, error: `這題提交太頻繁，請 ${SUBMIT_COOLDOWN_SECONDS} 秒後再試` };
  }
  // Only the latest (by id, as grades order them): in an exam the last one counts, so
  // after A and then B, sending A again changes the answer and must be possible.
  const [latest] = await tx
    .select({ verdict: submissions.verdict, language: submissions.language, code: submissions.code })
    .from(submissions)
    .where(
      and(
        eq(submissions.userId, userId),
        eq(submissions.problemId, problemId),
        assignmentId == null ? isNull(submissions.assignmentId) : eq(submissions.assignmentId, assignmentId),
        isNull(submissions.checkRevision),
      ),
    )
    .orderBy(desc(submissions.id))
    .limit(1);
  if (latest && !isFinal(latest.verdict) && latest.language === language && latest.code === code) {
    return { ok: false, error: "這份程式已經送出，正在等待評測，不用重交" };
  }
  const [{ queued }] = await tx
    .select({ queued: count() })
    .from(submissions)
    .where(
      and(
        eq(submissions.userId, userId),
        isNull(submissions.checkRevision),
        inArray(submissions.verdict, ["PENDING", "JUDGING"]),
      ),
    );
  if (queued >= MAX_QUEUED_PER_USER) return { ok: false, error: "還有提交在等待 Judge，請稍候" };
  return null;
}
