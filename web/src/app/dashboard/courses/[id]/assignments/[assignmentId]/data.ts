import "server-only";
import { notFound } from "next/navigation";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignments, courses } from "@/db/schema";
import { requireCourseManager } from "@/lib/auth";
import { assignmentStatusSql } from "@/lib/assignment-status";

/**
 * The assignment of /dashboard/courses/[id]/assignments/[assignmentId], for its
 * teachers and TAs (others go to /). 404 unless it belongs to the course in the URL.
 */
export async function loadAssignment(params: Promise<{ id: string; assignmentId: string }>) {
  const { id, assignmentId: aid } = await params;
  const courseId = Number(id);
  const assignmentId = Number(aid);
  if (!Number.isInteger(courseId) || courseId <= 0) notFound();
  const user = await requireCourseManager(courseId);
  if (!Number.isInteger(assignmentId) || assignmentId <= 0) notFound();

  const [row] = await db
    .select({
      assignment: assignments,
      status: assignmentStatusSql,
      course: courses,
      // Results to be released later, by the database's clock: set to come out at the end (「截止時自動公布成績」).
      releaseScheduled: sql<boolean>`coalesce(${assignments.resultsReleasedAt} > now(), false)`,
    })
    .from(assignments)
    .innerJoin(courses, eq(assignments.courseId, courses.id))
    .where(and(eq(assignments.id, assignmentId), eq(assignments.courseId, courseId)))
    .limit(1);
  if (!row) notFound();
  return { ...row, user };
}

export type LoadedAssignment = Awaited<ReturnType<typeof loadAssignment>>;
