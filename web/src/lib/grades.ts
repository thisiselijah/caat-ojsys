import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignmentProblems, problems, testcases, type AssignmentKind, type ScoringMode, type Verdict } from "@/db/schema";
import { countedRule, problemLabel, type CountedRule } from "@/lib/assignments";
import { formatPoints, pointsFor, type SubtaskTally } from "@/lib/scoring";
import { subtaskTalliesSql } from "@/lib/subtasks";
import { isFinal } from "@/lib/verdicts";

// Grading. Each assignment picks how a problem's points are earned (assignments.scoring):
// - proportional, as in the course's offline grader (grade.py + points.txt): the
//   points are split evenly among the test cases, so a submission earns score × passed / total,
//   or, for a problem with subtasks, by their weights among those that passed whole;
// - all_or_nothing: the whole score if every case (or subtask) passed, else 0.
// Which submission counts per problem depends on the assignment's kind (countedRule):
// - homework: the best one (most points, then the larger share of cases passed, then
//   the earliest), so trying something new never costs points;
// - exam: the last one, whatever its result, as on paper: the final answer counts.
// Either way only judged submissions take part: system errors (SE, never the
// student's fault) and those still being judged (the row says Judge 中) are skipped.
// Computed from the per-case results, not from submissions.score, which is a
// rounded-down percentage.

export type GradeProblem = {
  problemId: number;
  label: string; // A, B, …
  title: string;
  score: number;
  /** Test cases the problem has now. */
  cases: number;
};

export type CountedResult = { submissionId: number; ref: string; passed: number; total: number; points: number };

/** One finished-or-not submission, with its case counts. */
type SubmissionTally = {
  id: number;
  ref: string;
  userId: number;
  problemId: number;
  verdict: Verdict;
  createdAt: Date;
  passed: number;
  total: number;
  subtasks: SubtaskTally[];
};

export async function assignmentProblemsForGrading(assignmentId: number): Promise<GradeProblem[]> {
  const rows = await db
    .select({
      problemId: problems.id,
      title: problems.title,
      score: assignmentProblems.score,
      cases: sql<number>`(SELECT count(*)::int FROM ${testcases} WHERE ${testcases.problemId} = ${problems.id})`,
    })
    .from(assignmentProblems)
    .innerJoin(problems, eq(problems.id, assignmentProblems.problemId))
    .where(eq(assignmentProblems.assignmentId, assignmentId))
    .orderBy(asc(assignmentProblems.position), asc(assignmentProblems.problemId));
  return rows.map((r, i) => ({ ...r, label: problemLabel(i) }));
}

/**
 * Every submission of the assignment that counts (optionally one user's), with passed /
 * total cases. Only those the server got before the deadline as it is now (created_at
 * is that moment, see submitSolution): after the end is brought forward, the ones that
 * came in after it don't count (verification/Deadline.tla).
 */
async function tallies(assignmentId: number, userId?: number): Promise<SubmissionTally[]> {
  const { rows } = await db.execute<{
    id: number;
    ref: string;
    user_id: number;
    problem_id: number;
    verdict: Verdict;
    created_at: Date | string;
    passed: number;
    total: number;
    subtasks: SubtaskTally[];
  }>(sql`
    SELECT s.id, s.ref, s.user_id, s.problem_id, s.verdict, s.created_at,
           count(r.position) FILTER (WHERE r.verdict = 'AC')::int AS passed,
           count(r.position)::int AS total,
           ${subtaskTalliesSql(sql`s.id`, sql`s.problem_id`)} AS subtasks
      FROM submissions s
      JOIN assignments a ON a.id = s.assignment_id
      LEFT JOIN submission_results r ON r.submission_id = s.id
     WHERE s.assignment_id = ${assignmentId}
       AND s.check_revision IS NULL
       AND s.created_at < a.ends_at
       ${userId === undefined ? sql`` : sql`AND s.user_id = ${userId}`}
     GROUP BY s.id
     ORDER BY s.id`);
  return rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    userId: r.user_id,
    problemId: r.problem_id,
    verdict: r.verdict,
    createdAt: new Date(r.created_at),
    passed: r.passed,
    total: r.total,
    subtasks: r.subtasks,
  }));
}

/** Whether a submission is the one to count when it is the latest: judged, and not by a failing system. */
export const countsForGrade = (verdict: Verdict) => isFinal(verdict) && verdict !== "SE";

// Defined with the other assignment rules, where forms in the browser can use them too.
export { countedRule, countedRuleLabels, type CountedRule } from "@/lib/assignments";

const share = (t: { passed: number; total: number }) => (t.total > 0 ? t.passed / t.total : 0);

/**
 * The counted result per problem, from tallies in id order (verification/scoring.py
 * checks both rules). CE counts as 0; SE and unjudged ones are skipped.
 */
function countedByProblem(list: SubmissionTally[], scoreOf: Map<number, number>, mode: ScoringMode, rule: CountedRule) {
  const counted = new Map<number, CountedResult>();
  for (const t of list) {
    if (!countsForGrade(t.verdict)) continue;
    const points = pointsFor(scoreOf.get(t.problemId) ?? 0, t, mode);
    const prev = counted.get(t.problemId);
    // Best: strictly better only (more points, or as many with more cases passed), so ties keep the earlier one.
    if (rule === "best" && prev && (points < prev.points || (points === prev.points && share(t) <= share(prev)))) continue;
    counted.set(t.problemId, { submissionId: t.id, ref: t.ref, passed: t.passed, total: t.total, points });
  }
  return counted;
}

/** The student-facing view: one user's counted result per problem, and which problems they tried. */
export async function myGrades(
  userId: number,
  assignment: { id: number; kind: AssignmentKind; scoring: ScoringMode },
  list: { problemId: number; score: number }[],
) {
  const scoreOf = new Map(list.map((p) => [p.problemId, p.score]));
  const mine = await tallies(assignment.id, userId);
  return {
    counted: countedByProblem(mine, scoreOf, assignment.scoring, countedRule(assignment.kind)),
    tried: new Set(mine.map((t) => t.problemId)),
  };
}

export type GradeStatus = "ok" | "no_submission" | "judging" | "left_course";

export const gradeStatusLabels: Record<GradeStatus, string> = {
  ok: "已繳交",
  no_submission: "未繳交",
  judging: "Judge 中",
  left_course: "已退出課程",
};

export type GradeRow = {
  userId: number;
  account: string;
  status: GradeStatus;
  counted: Map<number, CountedResult>;
  points: number;
  passed: number;
  total: number;
  submissions: number;
  pending: number;
  systemErrors: number;
  lastSubmittedAt: Date | null;
};

/**
 * One row per student of the course, plus anyone who submitted and has left it
 * since. The course's TAs are left out: they submit only to try things.
 */
export async function assignmentGrades(courseId: number, assignment: { id: number; kind: AssignmentKind; scoring: ScoringMode }) {
  const assignmentId = assignment.id;
  const list = await assignmentProblemsForGrading(assignmentId);
  const scoreOf = new Map(list.map((p) => [p.problemId, p.score]));
  const all = await tallies(assignmentId);
  const rule = countedRule(assignment.kind);

  const { rows: people } = await db.execute<{ id: number; account: string; role: string | null }>(sql`
    SELECT u.id, u.account, m.role
      FROM users u
      LEFT JOIN course_members m ON m.user_id = u.id AND m.course_id = ${courseId}
     WHERE m.role = 'student'
        OR (m.user_id IS NULL AND u.id IN (
              SELECT user_id FROM submissions WHERE assignment_id = ${assignmentId} AND check_revision IS NULL))
     ORDER BY u.account`);

  const byUser = new Map<number, SubmissionTally[]>();
  for (const t of all) {
    const mine = byUser.get(t.userId);
    if (mine) mine.push(t);
    else byUser.set(t.userId, [t]);
  }

  const rows: GradeRow[] = people.map((p) => {
    const mine = byUser.get(p.id) ?? [];
    const counted = countedByProblem(mine, scoreOf, assignment.scoring, rule);
    const pending = mine.filter((t) => !isFinal(t.verdict)).length;
    let points = 0;
    let passed = 0;
    let total = 0;
    for (const prob of list) {
      const b = counted.get(prob.problemId);
      points += b?.points ?? 0;
      passed += b?.passed ?? 0;
      // A compile error has no case results: count the problem's cases then.
      total += b && b.total > 0 ? b.total : prob.cases;
    }
    const status: GradeStatus =
      mine.length === 0 ? "no_submission" : pending > 0 ? "judging" : p.role === null ? "left_course" : "ok";
    return {
      userId: p.id,
      account: p.account,
      status,
      counted,
      points,
      passed,
      total,
      submissions: mine.length,
      pending,
      systemErrors: mine.filter((t) => t.verdict === "SE").length,
      lastSubmittedAt: mine.length ? mine[mine.length - 1].createdAt : null,
    };
  });

  return { problems: list, rows, maxScore: list.reduce((sum, p) => sum + p.score, 0), scoring: assignment.scoring, rule };
}

export type Grades = Awaited<ReturnType<typeof assignmentGrades>>;

// ── Statistics (statistic.md of the offline grader) ──────────────────────────

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Over the students who submitted at least once, like the grader's "繳交人數". */
export function gradeStatistics({ problems: list, rows, maxScore }: Grades) {
  const submitted = rows.filter((r) => r.submissions > 0);
  const scores = submitted.map((r) => r.points);
  if (scores.length === 0) return null;

  const avg = mean(scores);
  const buckets = Array.from({ length: 11 }, () => 0); // 0–9%, …, 90–99%, 100%
  for (const s of scores) buckets[Math.min(Math.floor((s / (maxScore || 1)) * 10 + 1e-9), 10)]++;

  return {
    submitted: submitted.length,
    mean: avg,
    median: median(scores),
    stdev: Math.sqrt(mean(scores.map((s) => (s - avg) ** 2))),
    max: Math.max(...scores),
    min: Math.min(...scores),
    full: scores.filter((s) => Math.abs(s - maxScore) < 1e-6).length,
    buckets,
    perProblem: list.map((p) => {
      const pts = submitted.map((r) => r.counted.get(p.problemId)?.points ?? 0);
      const average = mean(pts);
      return {
        ...p,
        average,
        rate: p.score > 0 ? average / p.score : null,
        full: pts.filter((x) => p.score > 0 && Math.abs(x - p.score) < 1e-6).length,
      };
    }),
  };
}

/**
 * Pass rate of each current test case over the counted submissions that ran (not
 * CE), lowest first, with the most common failing verdict. A low rate
 * often means a wrong expected output, not a hard case.
 */
export async function testcasePassRates({ problems: list, rows }: Grades) {
  const ran = rows.flatMap((r) => [...r.counted.values()].filter((b) => b.total > 0).map((b) => b.submissionId));
  if (ran.length === 0) return [];

  const { rows: results } = await db.execute<{
    problem_id: number;
    testcase_id: number;
    position: number;
    is_sample: boolean;
    verdict: Verdict | null;
  }>(sql`
    SELECT t.problem_id, t.id AS testcase_id, t.position, t.is_sample, r.verdict
      FROM submission_results r
      JOIN testcases t ON t.id = r.testcase_id
     WHERE r.submission_id IN (${sql.join(ran.map((id) => sql`${id}`), sql`, `)})`);

  const label = new Map(list.map((p) => [p.problemId, p.label]));
  const cases = new Map<
    number,
    { problemId: number; label: string; position: number; isSample: boolean; runs: number; passed: number; failures: Map<string, number> }
  >();
  for (const r of results) {
    let c = cases.get(r.testcase_id);
    if (!c) {
      c = {
        problemId: r.problem_id,
        label: label.get(r.problem_id) ?? "?",
        position: r.position,
        isSample: r.is_sample,
        runs: 0,
        passed: 0,
        failures: new Map(),
      };
      cases.set(r.testcase_id, c);
    }
    c.runs++;
    if (r.verdict === "AC") c.passed++;
    else if (r.verdict) c.failures.set(r.verdict, (c.failures.get(r.verdict) ?? 0) + 1);
  }

  return [...cases.entries()]
    .map(([testcaseId, c]) => {
      const top = [...c.failures.entries()].sort((a, b) => b[1] - a[1])[0];
      return { testcaseId, ...c, rate: c.passed / c.runs, commonFailure: top ? { verdict: top[0] as Verdict, n: top[1] } : null };
    })
    .sort((a, b) => a.rate - b.rate || a.label.localeCompare(b.label) || a.position - b.position);
}

// ── CSV ──────────────────────────────────────────────────────────────────────

export { formatPoints, pointsFor };

/** Keeps a spreadsheet from running a cell as a formula (=, +, -, @, tab, CR). */
function csvCell(value: string | number): string {
  let s = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * The grader's grades.csv: student_id, score, max_score, passed, total, status,
 * one column per problem, then the number of submissions. Scores with two
 * decimals. UTF-8 with a BOM, so Excel shows Chinese titles.
 */
export function gradesCsv({ problems: list, rows, maxScore }: Grades): string {
  const header = [
    "student_id",
    "score",
    "max_score",
    "passed",
    "total",
    "status",
    ...list.map((p) => `${p.label} ${p.title}`),
    "submissions",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        csvCell(r.account),
        r.points.toFixed(2),
        maxScore.toFixed(2),
        r.passed,
        r.total,
        r.status,
        ...list.map((p) => (r.counted.get(p.problemId)?.points ?? 0).toFixed(2)),
        r.submissions,
      ].join(","),
    );
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}
