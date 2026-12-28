import type { ScoringMode, Verdict } from "@/db/schema";
import { isFinal } from "@/lib/verdicts";

// How a submission's points are counted, shared by the grades (src/lib/grades.ts)
// and every page that shows a submission. Usable in client components.

/** One subtask in one submission: the cases that ran in it, by today's grouping. */
export type SubtaskTally = { name: string; weight: number; passed: number; total: number };

/**
 * What a submission's cases came to. `subtasks`: those of the problem that have cases to
 * judge; empty when it has none (src/lib/subtasks.ts reads them).
 */
export type Tally = { passed: number; total: number; subtasks: SubtaskTally[] };

/** A subtask is earned only if it ran and every case in it passed. */
export const subtaskPassed = (g: { passed: number; total: number }) => g.total > 0 && g.passed === g.total;

/**
 * Points one submission earns on a problem worth `score`: the share of the weights of the
 * groups that passed. The groups are the subtasks; without any, every case is a group of
 * its own with weight 1. Cases outside the subtasks don't count then (usually the samples).
 * A problem without cases earns nothing. (verification/scoring.py)
 */
export function pointsFor(score: number, t: Tally, mode: ScoringMode): number {
  const grouped = t.subtasks.length > 0;
  const whole = grouped ? sumWeights(t.subtasks) : t.total;
  const earned = grouped ? sumWeights(t.subtasks.filter(subtaskPassed)) : t.passed;
  if (whole <= 0) return 0;
  return mode === "all_or_nothing" ? (earned === whole ? score : 0) : (score * earned) / whole;
}

export const sumWeights = (list: { weight: number }[]) => list.reduce((sum, g) => sum + g.weight, 0);

/** For the UI: "3", "3.33". */
export function formatPoints(x: number): string {
  const rounded = Math.round(x * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

/** A submission as lists and pages hold it: `maxPoints` / `scoring` are null for practice (no assignment). */
export type Scored = Tally & {
  verdict: Verdict;
  maxPoints: number | null;
  scoring: ScoringMode | null;
};

/**
 * "6.67／10 分", or null while judging, for practice (which isn't scored), and for an
 * exam whose results aren't released (src/lib/submissions.ts sends no points then).
 */
export function pointsLabel(s: Scored): string | null {
  if (!isFinal(s.verdict) || s.maxPoints === null || s.scoring === null) return null;
  return `${formatPoints(pointsFor(s.maxPoints, s, s.scoring))}／${s.maxPoints} 分`;
}

/** "通過 2／3 筆測資", or null when no case ran (judging, compile or system error). */
export function casesLabel(s: Scored): string | null {
  return isFinal(s.verdict) && s.total > 0 ? `通過 ${s.passed}／${s.total} 筆測資` : null;
}
