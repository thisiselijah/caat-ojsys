import "server-only";
import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignmentProblems, assignments, courses, problems, submissionResults, submissions, testcases } from "@/db/schema";
import { keptSubmissionCount } from "@/lib/deletion";
import { assignmentStatusSql } from "@/lib/assignment-status";
import { toFields } from "./fields";

const PREVIEW_CHARS = 160;
const OUTPUT_PREVIEW_CHARS = 2000;

/** Everything the workbench shows. Staff only: the caller checks. */
export async function getWorkbench(problemId: number) {
  const [problem] = await db.select().from(problems).where(eq(problems.id, problemId)).limit(1);
  if (!problem) return null;

  // Previews and sizes only: test data can be megabytes.
  const cases = await db
    .select({
      id: testcases.id,
      isSample: testcases.isSample,
      input: sql<string>`left(${testcases.input}, ${PREVIEW_CHARS})`,
      output: sql<string | null>`left(${testcases.output}, ${PREVIEW_CHARS})`,
      inputBytes: sql<number>`octet_length(${testcases.input})`,
      outputBytes: sql<number | null>`octet_length(${testcases.output})`,
    })
    .from(testcases)
    .where(eq(testcases.problemId, problemId))
    .orderBy(asc(testcases.position), asc(testcases.id));

  // Same rows as the student page gets.
  const samples = await db
    .select({ id: testcases.id, input: testcases.input, output: sql<string>`${testcases.output}` })
    .from(testcases)
    .where(and(eq(testcases.problemId, problemId), eq(testcases.isSample, true), isNotNull(testcases.output)))
    .orderBy(asc(testcases.position), asc(testcases.id));

  const usages = await db
    .select({ id: assignments.id, title: assignments.title, course: courses.nameZh, status: assignmentStatusSql })
    .from(assignmentProblems)
    .innerJoin(assignments, eq(assignments.id, assignmentProblems.assignmentId))
    .innerJoin(courses, eq(courses.id, assignments.courseId))
    .where(eq(assignmentProblems.problemId, problemId));

  const [latest] = await db
    .select({
      id: submissions.id,
      revision: submissions.checkRevision,
      verdict: submissions.verdict,
      score: submissions.score,
      message: submissions.message,
    })
    .from(submissions)
    .where(and(eq(submissions.problemId, problemId), isNotNull(submissions.checkRevision)))
    .orderBy(desc(submissions.id))
    .limit(1);

  const check = latest
    ? {
        id: latest.id,
        verdict: latest.verdict,
        score: latest.score,
        message: latest.message,
        stale: latest.revision !== problem.judgeRevision,
        results: await db
          .select({
            position: submissionResults.position,
            testcaseId: submissionResults.testcaseId,
            verdict: submissionResults.verdict,
            timeMs: submissionResults.timeMs,
            memoryKb: submissionResults.memoryKb,
            input: sql<string | null>`left(${testcases.input}, ${OUTPUT_PREVIEW_CHARS})`,
            expected: sql<string | null>`left(${testcases.output}, ${OUTPUT_PREVIEW_CHARS})`,
            actual: sql<string | null>`left(${submissionResults.actualOutput}, ${OUTPUT_PREVIEW_CHARS})`,
            actualBytes: sql<number | null>`octet_length(${submissionResults.actualOutput})`,
            actualCut: sql<boolean>`coalesce(char_length(${submissionResults.actualOutput}) > ${OUTPUT_PREVIEW_CHARS}, false)`,
            stderr: submissionResults.stderr,
          })
          .from(submissionResults)
          .leftJoin(testcases, eq(testcases.id, submissionResults.testcaseId))
          .where(eq(submissionResults.submissionId, latest.id))
          .orderBy(submissionResults.position),
      }
    : null;

  const submissionCount = await keptSubmissionCount(submissions.problemId, problemId);

  return { submissionCount, id: problem.id, fields: toFields(problem), cases, samples, usages, check };
}

export type Workbench = NonNullable<Awaited<ReturnType<typeof getWorkbench>>>;
export type Check = NonNullable<Workbench["check"]>;
