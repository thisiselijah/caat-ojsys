import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  assignmentProblems,
  assignments,
  courseMembers,
  courses,
  problems,
  type CourseRole,
  type Identity,
} from "@/db/schema";
import { isStaff } from "@/lib/auth";
import { assignmentStatusSql } from "@/lib/assignment-status";

type Viewer = { id: number; identity: Identity };

const assignmentColumns = {
  id: assignments.id,
  courseId: assignments.courseId,
  kind: assignments.kind,
  title: assignments.title,
  startsAt: assignments.startsAt,
  endsAt: assignments.endsAt,
  status: assignmentStatusSql,
};

/**
 * Courses the viewer is a member of, each with all its assignments (upcoming
 * ones included, so students can see what's coming; their problems stay
 * hidden until they start). Newest term first.
 */
export async function getMyCourses(viewer: Viewer) {
  const list = await db
    .select({
      id: courses.id,
      nameZh: courses.nameZh,
      nameEn: courses.nameEn,
      year: courses.year,
      semester: courses.semester,
      role: courseMembers.role,
    })
    .from(courseMembers)
    .innerJoin(courses, eq(courses.id, courseMembers.courseId))
    .where(eq(courseMembers.userId, viewer.id))
    .orderBy(desc(courses.year), desc(courses.semester), asc(courses.nameZh));
  if (list.length === 0) return [];

  const rows = await db
    .select(assignmentColumns)
    .from(assignments)
    .innerJoin(courseMembers, eq(courseMembers.courseId, assignments.courseId))
    .where(eq(courseMembers.userId, viewer.id))
    .orderBy(asc(assignments.startsAt), asc(assignments.id));

  return list.map((c) => ({ ...c, assignments: rows.filter((a) => a.courseId === c.id) }));
}

export type MyCourse = Awaited<ReturnType<typeof getMyCourses>>[number];

/**
 * A course page is open to its members; staff may open any course (to preview
 * what students see). Returns null otherwise, which callers turn into a 404.
 */
export async function getCourseForViewer(viewer: Viewer, courseId: number) {
  const [row] = await db
    .select({
      id: courses.id,
      nameZh: courses.nameZh,
      nameEn: courses.nameEn,
      year: courses.year,
      semester: courses.semester,
      role: courseMembers.role,
    })
    .from(courses)
    .leftJoin(
      courseMembers,
      and(eq(courseMembers.courseId, courses.id), eq(courseMembers.userId, viewer.id)),
    )
    .where(eq(courses.id, courseId))
    .limit(1);
  if (!row || (row.role === null && !isStaff(viewer.identity))) return null;

  const list = await db
    .select({
      ...assignmentColumns,
      problemCount: sql<number>`(SELECT count(*)::int FROM ${assignmentProblems} WHERE ${assignmentProblems.assignmentId} = ${assignments.id})`,
      totalScore: sql<number>`(SELECT coalesce(sum(${assignmentProblems.score}), 0)::int FROM ${assignmentProblems} WHERE ${assignmentProblems.assignmentId} = ${assignments.id})`,
    })
    .from(assignments)
    .where(eq(assignments.courseId, courseId))
    .orderBy(asc(assignments.startsAt), asc(assignments.id));

  return { ...row, role: row.role as CourseRole | null, assignments: list };
}

/**
 * One assignment of a course the viewer may open. Its problems are only
 * included once it has started, except for staff.
 */
export async function getAssignmentForViewer(viewer: Viewer, courseId: number, assignmentId: number) {
  const course = await getCourseForViewer(viewer, courseId);
  if (!course) return null;

  const [assignment] = await db
    .select({ ...assignmentColumns, description: assignments.description })
    .from(assignments)
    .where(and(eq(assignments.id, assignmentId), eq(assignments.courseId, courseId)))
    .limit(1);
  if (!assignment) return null;

  const showProblems = assignment.status !== "upcoming" || isStaff(viewer.identity);
  const items = showProblems
    ? await db
        .select({
          problemId: problems.id,
          title: problems.title,
          timeLimitMs: problems.timeLimitMs,
          memoryLimitKb: problems.memoryLimitKb,
          score: assignmentProblems.score,
        })
        .from(assignmentProblems)
        .innerJoin(problems, eq(problems.id, assignmentProblems.problemId))
        .where(eq(assignmentProblems.assignmentId, assignment.id))
        .orderBy(asc(assignmentProblems.position), asc(assignmentProblems.problemId))
    : null;

  return { course, assignment, problems: items };
}
