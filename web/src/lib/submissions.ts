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
import { problemHeldBack } from "@/lib/exam";
import { assignmentStatusAt, instant, resultsHiddenSql } from "@/lib/assignment-status";
import type { AssignmentStatus } from "@/lib/assignments";
import { sortLanguages, type LanguageId } from "@/lib/languages";
import { subtaskTalliesSql } from "@/lib/subtasks";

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
 *   `open` ones accept submissions; the others are listed so the UI can say why).
 *   Not to its students before it starts: that would tell them that a problem they
 *   know is in the coming exam;
 * - staff: also practice submissions (no assignment), for checking the problem; not on
 *   one held back from them (src/lib/exam.ts heldBackSql).
 */
/** `at`: the moment to judge open or ended at (the submit action's), now by default. */
export async function getSubmitTargets(viewer: Viewer, problemId: number, at?: string) {
  if (isTeacher(viewer)) return { targets: [] as SubmitTarget[], practice: true };

  const rows = await db
    .select({
      assignmentId: assignments.id,
      title: assignments.title,
      courseName: courses.nameZh,
      status: assignmentStatusAt(instant(at)),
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
    targets: rows.filter((r) => r.role !== "student" || r.status !== "upcoming").map(
      (r): SubmitTarget => ({
        assignmentId: r.assignmentId,
        label: `${r.courseName} · ${r.title}`,
        status: r.status,
        asStudent: r.role === "student",
        languages: sortLanguages(r.languages),
      }),
    ),
    // Not on a problem held back from them (an exam not yet started in a course they
    // take): its verdicts would tell about its hidden test data.
    practice: isStaff(viewer) && !(await problemHeldBack(viewer.id, problemId)),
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
  subtasks: subtaskTalliesSql(submissions.id, submissions.problemId),
  maxPoints: assignmentProblems.score,
  scoring: assignments.scoring,
  timeMs: submissions.timeMs,
  memoryKb: submissions.memoryKb,
  createdAt: submissions.createdAt,
  courseId: assignments.courseId,
  resultsHidden: resultsHiddenSql,
};

/**
 * What the viewer may see of a submission. Until the staff release an exam's results,
 * its students see the verdict (AC, WA, TLE…) but nothing that adds up to a score:
 * no cases passed, per-case results, time, memory or points. Done here, on the server:
 * what isn't shown isn't sent either. `hidden` lets the page say the rest comes later.
 */
function shown<T extends { resultsHidden: boolean; courseId: number | null }>(viewer: Viewer, row: T): T & { hidden: boolean } {
  const hidden = row.resultsHidden && !(row.courseId !== null && canManageCourse(viewer, row.courseId));
  if (!hidden) return { ...row, hidden: false };
  return { ...row, passed: 0, total: 0, subtasks: [], timeMs: null, memoryKb: null, maxPoints: null, scoring: null, hidden: true };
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
  return rows.map((row) => shown(viewer, row));
}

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
  const visible = shown(viewer, row);
  if (visible.hidden) return { ...visible, results: [] };

  const results = await db
    .select({
      position: submissionResults.position,
      verdict: sql<Verdict>`${submissionResults.verdict}`, // NULL only in checks
      timeMs: submissionResults.timeMs,
      memoryKb: submissionResults.memoryKb,
      // Students learn which cases are samples, nothing about hidden ones.
      isSample: sql<boolean>`coalesce(${testcases.isSample}, false)`,
      // And the subtask they lost, or earned, points with.
      subtask: testcases.groupName,
    })
    .from(submissionResults)
    .leftJoin(testcases, eq(testcases.id, submissionResults.testcaseId))
    .where(eq(submissionResults.submissionId, submissionId))
    .orderBy(submissionResults.position);

  return { ...visible, results };
}
