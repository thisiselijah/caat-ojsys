import "server-only";
import { and, count, countDistinct, eq, inArray, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { submissions, users } from "@/db/schema";
import type { Tx } from "@/db";

export const HAS_SUBMISSIONS = "已有提交，不能刪除";
/** For a TA: only teachers delete what students have submitted to. */
export const TEACHER_ONLY = "已有學生提交，只有老師可以刪除";

/**
 * Submissions that must survive: all but practice runs and checks of the reference,
 * which go with what they belong to. (Who made them doesn't say it: TAs change.)
 */
// Also the predicate of submissions_kept_idx (src/db/schema.ts), which the counts below rely on.
export const isKept = sql`(submissions.check_revision IS NULL AND NOT submissions.practice)`;

/**
 * Number of submissions to keep, per value of `column` (optionally only some
 * values: `among`). Absent = none.
 */
export async function keptSubmissionCounts(column: PgColumn, among?: number[]) {
  if (among?.length === 0) return new Map<number, number>();
  const rows = await db
    .select({ id: column, n: count() })
    .from(submissions)
    .where(and(isKept, among ? inArray(column, among) : undefined))
    .groupBy(column);
  return new Map(rows.map((r) => [r.id as number, r.n]));
}

/** Like keptSubmissionCounts, counting the people who made them. */
export async function keptSubmitterCounts(column: PgColumn, among?: number[]) {
  if (among?.length === 0) return new Map<number, number>();
  const rows = await db
    .select({ id: column, n: countDistinct(submissions.userId) })
    .from(submissions)
    .where(and(isKept, among ? inArray(column, among) : undefined))
    .groupBy(column);
  return new Map(rows.map((r) => [r.id as number, r.n]));
}

export async function keptSubmissionCount(column: PgColumn, id: number) {
  const [{ n }] = await db.select({ n: count() }).from(submissions).where(and(eq(column, id), isKept));
  return n;
}

/**
 * Before deleting a user or a problem, whose row the caller has locked FOR UPDATE:
 * drops what may go. If anything is left, the foreign key refuses the delete.
 */
export async function deleteDisposableSubmissions(tx: Tx, column: PgColumn, id: number) {
  await tx.delete(submissions).where(and(eq(column, id), sql`NOT ${isKept}`));
}

/**
 * A teacher's delete: every submission of `column = id`, students' included, with
 * their results (ON DELETE CASCADE). The caller has locked the row FOR UPDATE, so a
 * submission sent meanwhile waits for it and then fails its foreign key; one being
 * judged can no longer be written back (the worker's finish finds no row).
 */
export async function deleteAllSubmissions(tx: Tx, column: PgColumn, id: number) {
  await tx.delete(submissions).where(eq(column, id));
}

/** Whether `column = id` has submissions that must survive (see isKept). */
export async function hasKeptSubmissions(tx: Tx, column: PgColumn, id: number) {
  const [row] = await tx.select({ id: submissions.id }).from(submissions).where(and(eq(column, id), isKept)).limit(1);
  return row !== undefined;
}

/**
 * Deletes an account. `purge` (a teacher): with every submission of theirs; else
 * only if none must survive (practice runs and checks go). The row is locked first,
 * so a submission sent meanwhile waits and then fails its foreign key. Returns why
 * not, if not; an account already gone counts as deleted.
 */
export async function deleteUser(tx: Tx, userId: number, purge: boolean): Promise<string | null> {
  const [found] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
  if (!found) return null;
  if (purge) await deleteAllSubmissions(tx, submissions.userId, userId);
  else if (await hasKeptSubmissions(tx, submissions.userId, userId)) return TEACHER_ONLY;
  else await deleteDisposableSubmissions(tx, submissions.userId, userId);
  // Memberships, invitations and reset links go with it (ON DELETE CASCADE).
  await tx.delete(users).where(eq(users.id, userId));
  return null;
}
