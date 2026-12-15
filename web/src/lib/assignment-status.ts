import { sql, type SQL } from "drizzle-orm";
import { assignments } from "@/db/schema";
import type { AssignmentStatus } from "@/lib/assignments";

/** A moment for SQL: `at` (a timestamptz as text, from the database), or now(). */
export const instant = (at?: string): SQL => (at === undefined ? sql`now()` : sql`${at}::timestamptz`);

/** Assignment status at a moment, computed by the DB, so rendering doesn't depend on the clock. */
export const assignmentStatusAt = (at: SQL) => sql<AssignmentStatus>`CASE
  WHEN ${at} < ${assignments.startsAt} THEN 'upcoming'
  WHEN ${at} < ${assignments.endsAt} THEN 'open'
  ELSE 'ended' END`;
export const assignmentStatusSql = assignmentStatusAt(sql`now()`);

/**
 * Whether the results of the assignment's submissions are still hidden from its
 * students: exams, until the staff release them (by the DB's clock). False when
 * there is no assignment (practice), so it works on a left join too.
 */
export const resultsHiddenSql = sql<boolean>`coalesce(${assignments.kind} = 'exam' AND (${assignments.resultsReleasedAt} IS NULL OR ${assignments.resultsReleasedAt} > now()), false)`;
