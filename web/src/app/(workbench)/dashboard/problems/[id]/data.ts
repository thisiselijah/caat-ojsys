import "server-only";
import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  assignmentProblems,
  assignments,
  courses,
  problemLanguages,
  problems,
  submissionResults,
  submissions,
  subtasks,
  testcases,
} from "@/db/schema";
import { isLanguageId, sortLanguages, type LanguageId } from "@/lib/languages";
import type { Verdict } from "@/db/schema";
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
      name: testcases.name,
      subtask: testcases.groupName,
      input: sql<string>`left(${testcases.input}, ${PREVIEW_CHARS})`,
      output: sql<string | null>`left(${testcases.output}, ${PREVIEW_CHARS})`,
      inputBytes: sql<number>`octet_length(${testcases.input})`,
      outputBytes: sql<number | null>`octet_length(${testcases.output})`,
    })
    .from(testcases)
    .where(eq(testcases.problemId, problemId))
    .orderBy(asc(testcases.position), asc(testcases.id));

  const subtaskList = await db
    .select({ name: subtasks.name, weight: subtasks.weight })
    .from(subtasks)
    .where(eq(subtasks.problemId, problemId))
    .orderBy(asc(subtasks.position), asc(subtasks.name));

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

  const rows = await db.select().from(problemLanguages).where(eq(problemLanguages.problemId, problemId));

  // The latest check of each reference: a whole program's (whatever its language), or
  // each language's of a function problem, in the listed order.
  const checked: (LanguageId | null)[] =
    problem.mode === "function" ? sortLanguages(rows.map((r) => r.language)) : [null];
  const checks = await Promise.all(
    checked.map(async (language) => {
      const [latest] = await db
        .select({
          id: submissions.id,
          revision: submissions.checkRevision,
          verdict: submissions.verdict,
          score: submissions.score,
          message: submissions.message,
        })
        .from(submissions)
        .where(
          and(
            eq(submissions.problemId, problemId),
            isNotNull(submissions.checkRevision),
            language ? eq(submissions.language, language) : undefined,
          ),
        )
        .orderBy(desc(submissions.id))
        .limit(1);
      return { language, check: latest ? await withResults(latest, problem.judgeRevision) : null };
    }),
  );

  const submissionCount = await keptSubmissionCount(submissions.problemId, problemId);

  return {
    submissionCount,
    id: problem.id,
    fields: toFields(problem, rows),
    // What students see of each language (the starter), for the student view.
    savedLanguages: sortLanguages(rows.map((r) => r.language).filter(isLanguageId)),
    cases,
    subtasks: subtaskList,
    samples,
    usages,
    checks,
  };
}

async function withResults(
  latest: { id: number; revision: number | null; verdict: Verdict; score: number | null; message: string | null },
  judgeRevision: number,
) {
  return {
    id: latest.id,
    verdict: latest.verdict,
    score: latest.score,
    message: latest.message,
    stale: latest.revision !== judgeRevision,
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
  };
}

export type Workbench = NonNullable<Awaited<ReturnType<typeof getWorkbench>>>;
export type Check = NonNullable<Workbench["checks"][number]["check"]>;
