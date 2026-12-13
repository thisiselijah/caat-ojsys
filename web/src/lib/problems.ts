import "server-only";
import { problemLanguageListSql } from "@/lib/problem-languages";
import { and, asc, desc, eq, exists, inArray, isNotNull, lte, not, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { assignmentProblems, assignments, courseMembers, courses, problemLanguages, problems, testcases } from "@/db/schema";
import { ALL_LANGUAGES, isLanguageId, sortLanguages } from "@/lib/languages";
import { isStaff, isTeacher, type CurrentUser } from "@/lib/auth";
import { heldBackSql } from "@/lib/exam";

type Viewer = CurrentUser;

/**
 * Who can see a problem:
 * - teachers: every problem;
 * - TAs of any course: every problem (the bank is shared), but those of exams not yet
 *   started in a course where they are a student (heldBackSql);
 * - students: problems in an assignment of a course they belong to, once
 *   that assignment has started (so exam problems don't leak early).
 * Returns undefined (no filter) for teachers.
 */
function visibleTo(viewer: Viewer): SQL | undefined {
  if (isTeacher(viewer)) return undefined;
  if (isStaff(viewer)) return not(heldBackSql(viewer.id));
  return exists(
    db
      .select({ one: sql`1` })
      .from(assignmentProblems)
      .innerJoin(assignments, eq(assignments.id, assignmentProblems.assignmentId))
      .innerJoin(courseMembers, eq(courseMembers.courseId, assignments.courseId))
      .where(
        and(
          eq(assignmentProblems.problemId, problems.id),
          eq(courseMembers.userId, viewer.id),
          lte(assignments.startsAt, sql`now()`),
        ),
      ),
  );
}

export type ProblemUsage = {
  problemId: number;
  assignmentId: number;
  assignmentTitle: string;
  kind: "homework" | "exam";
  courseId: number;
  courseName: string;
};

/**
 * Assignments the problems appear in, as far as the viewer may know:
 * staff see all of them; students only started ones in their own courses.
 */
async function usagesOf(viewer: Viewer, problemIds: number[]): Promise<ProblemUsage[]> {
  if (problemIds.length === 0) return [];
  const conditions = [inArray(assignmentProblems.problemId, problemIds)];
  if (!isStaff(viewer)) {
    conditions.push(
      lte(assignments.startsAt, sql`now()`),
      exists(
        db
          .select({ one: sql`1` })
          .from(courseMembers)
          .where(and(eq(courseMembers.courseId, assignments.courseId), eq(courseMembers.userId, viewer.id))),
      ),
    );
  }
  return db
    .select({
      problemId: assignmentProblems.problemId,
      assignmentId: assignments.id,
      assignmentTitle: assignments.title,
      kind: assignments.kind,
      courseId: courses.id,
      courseName: courses.nameZh,
    })
    .from(assignmentProblems)
    .innerJoin(assignments, eq(assignments.id, assignmentProblems.assignmentId))
    .innerJoin(courses, eq(courses.id, assignments.courseId))
    .where(and(...conditions))
    .orderBy(desc(courses.year), desc(courses.semester), asc(assignments.startsAt));
}

const listColumns = {
  id: problems.id,
  title: problems.title,
  timeLimitMs: problems.timeLimitMs,
  memoryLimitKb: problems.memoryLimitKb,
};

/** Problems the viewer may open, with where each one is used. */
export async function listVisibleProblems(viewer: Viewer) {
  const list = await db.select(listColumns).from(problems).where(visibleTo(viewer)).orderBy(asc(problems.id));
  const usages = await usagesOf(viewer, list.map((p) => p.id));
  return list.map((p) => ({ ...p, usages: usages.filter((u) => u.problemId === p.id) }));
}

/** One problem if the viewer may open it, else null (callers show 404 either way). */
export async function getVisibleProblem(viewer: Viewer, problemId: number) {
  const [problem] = await db
    // Never the driver or the reference: students get this object.
    .select({
      ...listColumns,
      description: problems.description,
      mode: problems.mode,
      languages: problemLanguageListSql,
    })
    .from(problems)
    .where(and(eq(problems.id, problemId), visibleTo(viewer)))
    .limit(1);
  if (!problem) return null;
  // Only sample cases are ever sent to the page; hidden test data stays on the server.
  const samples = await db
    .select({ id: testcases.id, input: testcases.input, output: sql<string>`${testcases.output}` })
    .from(testcases)
    .where(and(eq(testcases.problemId, problem.id), eq(testcases.isSample, true), isNotNull(testcases.output)))
    .orderBy(asc(testcases.position), asc(testcases.id));
  // Function problems: what students start from in each language (never the driver or reference).
  const starters =
    problem.mode === "function"
      ? (
          await db
            .select({ language: problemLanguages.language, code: problemLanguages.starterCode })
            .from(problemLanguages)
            .where(eq(problemLanguages.problemId, problem.id))
        ).flatMap((s) => (isLanguageId(s.language) ? [{ language: s.language, code: s.code }] : []))
      : [];
  starters.sort((a, b) => ALL_LANGUAGES.indexOf(a.language) - ALL_LANGUAGES.indexOf(b.language));
  return {
    ...problem,
    languages: sortLanguages(problem.languages),
    starters,
    samples,
    usages: await usagesOf(viewer, [problem.id]),
  };
}
