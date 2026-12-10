import "server-only";
import { and, count, eq, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { submissions } from "@/db/schema";
import type { Tx } from "@/db";

export const HAS_SUBMISSIONS = "已有提交，不能刪除";

/**
 * Submissions that must survive: all but practice runs and checks of the reference,
 * which go with what they belong to. (Who made them doesn't say it: TAs change.)
 */
const isKept = sql`(submissions.check_revision IS NULL AND NOT submissions.practice)`;

/** Number of submissions to keep, per value of `column`. Absent = none. */
export async function keptSubmissionCounts(column: PgColumn) {
  const rows = await db.select({ id: column, n: count() }).from(submissions).where(isKept).groupBy(column);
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
