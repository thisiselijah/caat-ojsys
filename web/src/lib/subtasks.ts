import "server-only";
import { sql, type SQLWrapper } from "drizzle-orm";
import type { SubtaskTally } from "@/lib/scoring";

/**
 * SQL: the subtasks of a submission's problem with its cases passed and run in each, for
 * src/lib/scoring.ts. By the grouping and the weights as they are now, so changing them
 * changes past grades, without judging again. A subtask without a case to judge (none, or
 * none with an answer) is left out: nobody could earn it.
 */
export const subtaskTalliesSql = (submissionId: SQLWrapper, problemId: SQLWrapper) => sql<SubtaskTally[]>`(
  SELECT coalesce(json_agg(json_build_object('name', g.name, 'weight', g.weight, 'passed', c.passed, 'total', c.total)
                           ORDER BY g.position, g.name), '[]'::json)
    FROM subtasks g
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE r.verdict = 'AC')::int AS passed, count(*)::int AS total
        FROM submission_results r JOIN testcases t ON t.id = r.testcase_id
       WHERE r.submission_id = ${submissionId} AND t.problem_id = g.problem_id AND t.group_name = g.name) c
   WHERE g.problem_id = ${problemId}
     AND EXISTS (SELECT 1 FROM testcases t
                  WHERE t.problem_id = g.problem_id AND t.group_name = g.name AND t.output IS NOT NULL))`;
