import "server-only";
import { problemLanguageListSql } from "@/lib/problem-languages";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  assignmentProblems,
  assignments,
  courseMembers,
  courses,
  problems,
  type CourseRole,
} from "@/db/schema";
import { canManageCourse, isTeacher, type CurrentUser } from "@/lib/auth";
import { assignmentStatusSql, resultsHiddenSql } from "@/lib/assignment-status";

type Viewer = CurrentUser;

const assignmentColumns = {
  id: assignments.id,
  courseId: assignments.courseId,
  kind: assignments.kind,
  scoring: assignments.scoring,
  resultsHidden: resultsHiddenSql,
  title: assignments.title,
  startsAt: assignments.startsAt,
  endsAt: assignments.endsAt,
  status: assignmentStatusSql,
  /** Until it starts, by the database's clock (negative once it has): see examStartsIn. */
  msToStart: sql<number>`(extract(epoch from ${assignments.startsAt} - now()) * 1000)::float8`,
};

/**
 * When the exams of a list start, for a page to fetch itself again then
 * (src/app/(app)/refresh-at-exam-start.tsx). Homework starts quietly: its page is a
 * reload away, and nothing locks.
 */
export function examStartsIn(list: { kind: string; msToStart: number }[]): number[] {
  return list.filter((a) => a.kind === "exam" && a.msToStart > 0).map((a) => a.msToStart);
}

/**
 * The courses the viewer's lists show, newest term first, each with all its
 * assignments (upcoming ones included, so students can see what's coming;
 * their problems stay hidden until they start).
 * - students and TAs: the courses they are a member of;
 * - teachers: every course, as they may open any (creating one doesn't make you
 *   a member). `role` is null where they aren't one.
 */
export async function getListedCourses(viewer: Viewer) {
  const everyCourse = isTeacher(viewer);
  const list = await db
    .select({
      id: courses.id,
      nameZh: courses.nameZh,
      nameEn: courses.nameEn,
      year: courses.year,
      semester: courses.semester,
      role: courseMembers.role,
    })
    .from(courses)
    .leftJoin(courseMembers, and(eq(courseMembers.courseId, courses.id), eq(courseMembers.userId, viewer.id)))
    .where(everyCourse ? undefined : isNotNull(courseMembers.userId))
    .orderBy(desc(courses.year), desc(courses.semester), asc(courses.nameZh));
  if (list.length === 0) return [];

  const rows = await db
    .select(assignmentColumns)
    .from(assignments)
    .where(inArray(assignments.courseId, list.map((c) => c.id)))
    .orderBy(asc(assignments.startsAt), asc(assignments.id));

  return list.map((c) => ({ ...c, assignments: rows.filter((a) => a.courseId === c.id) }));
}

export type ListedCourse = Awaited<ReturnType<typeof getListedCourses>>[number];

/**
 * A course page is open to its members; teachers may open any course (to
 * preview what students see). Returns null otherwise, which callers turn into a 404.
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
  if (!row || (row.role === null && !isTeacher(viewer))) return null;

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
 * included once it has started, except for those who manage the course.
 */
export async function getAssignmentForViewer(viewer: Viewer, courseId: number, assignmentId: number) {
  const course = await getCourseForViewer(viewer, courseId);
  if (!course) return null;

  const [assignment] = await db
    .select({ ...assignmentColumns, description: assignments.description, languages: assignments.languages })
    .from(assignments)
    .where(and(eq(assignments.id, assignmentId), eq(assignments.courseId, courseId)))
    .limit(1);
  if (!assignment) return null;

  const showProblems = assignment.status !== "upcoming" || canManageCourse(viewer, courseId);
  const items = showProblems
    ? await db
        .select({
          problemId: problems.id,
          title: problems.title,
          timeLimitMs: problems.timeLimitMs,
          memoryLimitKb: problems.memoryLimitKb,
          score: assignmentProblems.score,
          languages: problemLanguageListSql,
        })
        .from(assignmentProblems)
        .innerJoin(problems, eq(problems.id, assignmentProblems.problemId))
        .where(eq(assignmentProblems.assignmentId, assignment.id))
        .orderBy(asc(assignmentProblems.position), asc(assignmentProblems.problemId))
    : null;

  return { course, assignment, problems: items };
}
