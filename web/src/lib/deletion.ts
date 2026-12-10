import "server-only";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { submissions } from "@/db/schema";
import type { Tx } from "@/db";

export const HAS_SUBMISSIONS = "已有提交，不能刪除";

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
