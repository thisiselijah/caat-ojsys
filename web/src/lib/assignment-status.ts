import { sql } from "drizzle-orm";
import { assignments } from "@/db/schema";
import type { AssignmentStatus } from "@/lib/assignments";

/** Assignment status computed by the DB, so rendering doesn't depend on the clock. */
export const assignmentStatusSql = sql<AssignmentStatus>`CASE
  WHEN now() < ${assignments.startsAt} THEN 'upcoming'
  WHEN now() < ${assignments.endsAt} THEN 'open'
  ELSE 'ended' END`;

/**
 * Whether the results of the assignment's submissions are still hidden from its
 * students: exams, until the staff release them (by the DB's clock). False when
 * there is no assignment (practice), so it works on a left join too.
 */
export const resultsHiddenSql = sql<boolean>`coalesce(${assignments.kind} = 'exam' AND (${assignments.resultsReleasedAt} IS NULL OR ${assignments.resultsReleasedAt} > now()), false)`;
