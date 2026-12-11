import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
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
import { assignmentStatusSql, resultsHiddenSql } from "@/lib/assignment-status";
import type { ShownVerdict } from "@/lib/verdicts";
import type { AssignmentStatus } from "@/lib/assignments";
import { sortLanguages, type LanguageId } from "@/lib/languages";

type Viewer = CurrentUser;

export type SubmitTarget = {
  assignmentId: number;
  label: string;
  status: AssignmentStatus;
  /** false: the viewer is the course's TA, who submits there only on purpose. */
  asStudent: boolean;
  /** What the assignment accepts (the problem may allow fewer). */
  languages: LanguageId[];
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
      languages: assignments.languages,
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
        languages: sortLanguages(r.languages),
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
  courseId: assignments.courseId,
  resultsHidden: resultsHiddenSql,
};

// Shown during an unreleased exam: they say nothing about the test data.
const ALWAYS_SHOWN: ShownVerdict[] = ["PENDING", "JUDGING", "CE", "SE"];

/**
 * What the viewer may see of a submission: an exam's results stay hidden from its
 * students until the staff release them, so a judged one says only that it was
 * judged — no verdict, cases, time, memory or points. A compile or system error
 * is still shown (it is about the code or the judge, not the test data).
 * Done here, on the server: what isn't shown isn't sent either.
 */
function shown<T extends { verdict: ShownVerdict; resultsHidden: boolean; courseId: number | null }>(
  viewer: Viewer,
  row: T,
): T & { hidden: boolean } {
  const hidden = row.resultsHidden && !(row.courseId !== null && canManageCourse(viewer, row.courseId));
  if (!hidden) return { ...row, hidden: false };
  const masked = { ...row, passed: 0, total: 0, timeMs: null, memoryKb: null };
  return ALWAYS_SHOWN.includes(row.verdict) ? { ...masked, hidden: false } : { ...masked, hidden: true, verdict: "HIDDEN" };
}

/**
 * The viewer's own submissions, newest first, optionally for one problem or only
 * in some assignments (an exam: src/lib/exam.ts).
 */
export async function listMySubmissions(
  viewer: Viewer,
  opts: { problemId?: number; assignmentIds?: number[]; limit?: number } = {},
) {
  const rows = await db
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
        opts.assignmentIds ? inArray(submissions.assignmentId, opts.assignmentIds.length ? opts.assignmentIds : [-1]) : undefined,
      ),
    )
    .orderBy(desc(submissions.id))
    .limit(opts.limit ?? 50);
  return rows.map((row) => shown(viewer, row as typeof row & { verdict: ShownVerdict }));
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
  const visible = shown(viewer, row as typeof row & { verdict: ShownVerdict });
  if (visible.hidden) return { ...visible, results: [] };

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

  return { ...visible, results };
}
