import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  assignmentProblems,
  assignments,
  courseMembers,
  courses,
  problems,
  submissionResults,
  submissions,
  testcases,
  users,
  type Identity,
} from "@/db/schema";
import { isStaff } from "@/lib/auth";
import { assignmentStatusSql } from "@/lib/assignment-status";
import type { AssignmentStatus } from "@/lib/assignments";

type Viewer = { id: number; identity: Identity };

export type SubmitTarget = { assignmentId: number; label: string; status: AssignmentStatus };

/**
 * Where the viewer may submit this problem:
 * - students: assignments of their courses that contain it (only `open` ones
 *   accept submissions; the others are listed so the UI can say why);
 * - staff: practice submissions (no assignment), for checking the problem.
 */
export async function getSubmitTargets(viewer: Viewer, problemId: number) {
  if (isStaff(viewer.identity)) return { targets: [] as SubmitTarget[], practice: true };

  const rows = await db
    .select({
      assignmentId: assignments.id,
      title: assignments.title,
      courseName: courses.nameZh,
      status: assignmentStatusSql,
    })
    .from(assignmentProblems)
    .innerJoin(assignments, eq(assignments.id, assignmentProblems.assignmentId))
    .innerJoin(courses, eq(courses.id, assignments.courseId))
    .innerJoin(
      courseMembers,
      and(eq(courseMembers.courseId, assignments.courseId), eq(courseMembers.userId, viewer.id)),
    )
    .where(eq(assignmentProblems.problemId, problemId))
    .orderBy(desc(assignments.startsAt));

  return {
    targets: rows.map((r) => ({ assignmentId: r.assignmentId, label: `${r.courseName} · ${r.title}`, status: r.status })),
    practice: false,
  };
}

const listColumns = {
  id: submissions.id,
  problemId: submissions.problemId,
  problemTitle: problems.title,
  assignmentId: submissions.assignmentId,
  assignmentTitle: assignments.title,
  verdict: submissions.verdict,
  score: submissions.score,
  timeMs: submissions.timeMs,
  memoryKb: submissions.memoryKb,
  createdAt: submissions.createdAt,
};

/** The viewer's own submissions, newest first (optionally for one problem). */
export async function listMySubmissions(viewer: Viewer, opts: { problemId?: number; limit?: number } = {}) {
  return db
    .select(listColumns)
    .from(submissions)
    .innerJoin(problems, eq(problems.id, submissions.problemId))
    .leftJoin(assignments, eq(assignments.id, submissions.assignmentId))
    .where(
      and(
        eq(submissions.userId, viewer.id),
        opts.problemId ? eq(submissions.problemId, opts.problemId) : undefined,
      ),
    )
    .orderBy(desc(submissions.id))
    .limit(opts.limit ?? 50);
}

export type SubmissionListItem = Awaited<ReturnType<typeof listMySubmissions>>[number];

/** A submission with per-case results, for its owner or staff; null otherwise (→ 404). */
export async function getSubmissionForViewer(viewer: Viewer, submissionId: number) {
  const [row] = await db
    .select({
      ...listColumns,
      userId: submissions.userId,
      account: users.account,
      language: submissions.language,
      code: submissions.code,
      message: submissions.message,
      judgedAt: submissions.judgedAt,
      courseId: assignments.courseId,
    })
    .from(submissions)
    .innerJoin(problems, eq(problems.id, submissions.problemId))
    .innerJoin(users, eq(users.id, submissions.userId))
    .leftJoin(assignments, eq(assignments.id, submissions.assignmentId))
    .where(eq(submissions.id, submissionId))
    .limit(1);
  if (!row || (row.userId !== viewer.id && !isStaff(viewer.identity))) return null;

  const results = await db
    .select({
      position: submissionResults.position,
      verdict: submissionResults.verdict,
      timeMs: submissionResults.timeMs,
      memoryKb: submissionResults.memoryKb,
      // Students learn which cases are samples, nothing about hidden ones.
      isSample: sql<boolean>`coalesce(${testcases.isSample}, false)`,
    })
    .from(submissionResults)
    .leftJoin(testcases, eq(testcases.id, submissionResults.testcaseId))
    .where(eq(submissionResults.submissionId, submissionId))
    .orderBy(submissionResults.position);

  return { ...row, results };
}

/** Best score (0–100) per problem of an assignment for one user. */
export async function bestScores(userId: number, assignmentId: number, problemIds: number[]) {
  if (problemIds.length === 0) return new Map<number, { best: number; tries: number }>();
  const rows = await db
    .select({
      problemId: submissions.problemId,
      best: sql<number>`coalesce(max(${submissions.score}), 0)::int`,
      tries: sql<number>`count(*)::int`,
    })
    .from(submissions)
    .where(
      and(
        eq(submissions.userId, userId),
        eq(submissions.assignmentId, assignmentId),
        inArray(submissions.problemId, problemIds),
      ),
    )
    .groupBy(submissions.problemId);
  return new Map(rows.map((r) => [r.problemId, { best: r.best, tries: r.tries }]));
}
