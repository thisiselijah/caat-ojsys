import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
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
  type Verdict,
} from "@/db/schema";
import { canManageCourse, isStaff, isTeacher, type CurrentUser } from "@/lib/auth";
import { assignmentStatusSql } from "@/lib/assignment-status";
import type { AssignmentStatus } from "@/lib/assignments";

type Viewer = CurrentUser;

export type SubmitTarget = {
  assignmentId: number;
  label: string;
  status: AssignmentStatus;
  /** false: the viewer is the course's TA, who submits there only on purpose. */
  asStudent: boolean;
};

/**
 * Where the viewer may submit this problem:
 * - members of a course, its TAs included: its assignments that contain it (only
 *   `open` ones accept submissions; the others are listed so the UI can say why);
 * - staff: also practice submissions (no assignment), for checking the problem.
 */
export async function getSubmitTargets(viewer: Viewer, problemId: number) {
  if (isTeacher(viewer)) return { targets: [] as SubmitTarget[], practice: true };

  const rows = await db
    .select({
      assignmentId: assignments.id,
      title: assignments.title,
      courseName: courses.nameZh,
      status: assignmentStatusSql,
      role: courseMembers.role,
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
    targets: rows.map(
      (r): SubmitTarget => ({
        assignmentId: r.assignmentId,
        label: `${r.courseName} · ${r.title}`,
        status: r.status,
        asStudent: r.role === "student",
      }),
    ),
    practice: isStaff(viewer),
  };
}

// No id: it would tell how many submissions there are. Pages use `ref`.
const listColumns = {
  ref: submissions.ref,
  problemId: submissions.problemId,
  problemTitle: problems.title,
  assignmentId: submissions.assignmentId,
  assignmentTitle: assignments.title,
  verdict: submissions.verdict,
  // For src/lib/scoring.ts: cases passed / run, and the problem's points and the
  // assignment's scoring (both null for practice).
  passed: sql<number>`(SELECT count(*)::int FROM submission_results r WHERE r.submission_id = ${submissions.id} AND r.verdict = 'AC')`,
  total: sql<number>`(SELECT count(*)::int FROM submission_results r WHERE r.submission_id = ${submissions.id})`,
  maxPoints: assignmentProblems.score,
  scoring: assignments.scoring,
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
    .leftJoin(
      assignmentProblems,
      and(eq(assignmentProblems.assignmentId, submissions.assignmentId), eq(assignmentProblems.problemId, submissions.problemId)),
    )
    .where(
      and(
        eq(submissions.userId, viewer.id),
        isNull(submissions.checkRevision),
        opts.problemId ? eq(submissions.problemId, opts.problemId) : undefined,
      ),
    )
    .orderBy(desc(submissions.id))
    .limit(opts.limit ?? 50);
}

export type SubmissionListItem = Awaited<ReturnType<typeof listMySubmissions>>[number];

/**
 * A submission by its public `ref` (src/lib/submission-ref.ts), with per-case
 * results, for its owner, teachers and the TAs of its course; null otherwise (→ 404).
 */
export async function getSubmissionForViewer(viewer: Viewer, ref: string) {
  const [found] = await db
    .select({
      ...listColumns,
      id: submissions.id,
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
    .leftJoin(
      assignmentProblems,
      and(eq(assignmentProblems.assignmentId, submissions.assignmentId), eq(assignmentProblems.problemId, submissions.problemId)),
    )
    // Checks hold test data and the reference: only the workbench shows them.
    .where(and(eq(submissions.ref, ref), isNull(submissions.checkRevision)))
    .limit(1);
  if (!found) return null;
  const { id: submissionId, ...row } = found;
  // Practice has no course: only its author and teachers see it.
  const manages = row.courseId === null ? isTeacher(viewer) : canManageCourse(viewer, row.courseId);
  if (row.userId !== viewer.id && !manages) return null;

  const results = await db
    .select({
      position: submissionResults.position,
      verdict: sql<Verdict>`${submissionResults.verdict}`, // NULL only in checks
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
