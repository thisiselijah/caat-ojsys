import type { ScoringMode, Verdict } from "@/db/schema";
import { isFinal } from "@/lib/verdicts";

// How a submission's points are counted, shared by the grades (src/lib/grades.ts)
// and every page that shows a submission. Usable in client components.

/** Points one submission earns on a problem worth `score`. A problem without cases earns nothing. */
export function pointsFor(score: number, passed: number, total: number, mode: ScoringMode): number {
  if (total <= 0) return 0;
  return mode === "all_or_nothing" ? (passed === total ? score : 0) : (score * passed) / total;
}

/** For the UI: "3", "3.33". */
export function formatPoints(x: number): string {
  const rounded = Math.round(x * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

/** A submission as lists and pages hold it: `maxPoints` / `scoring` are null for practice (no assignment). */
export type Scored = {
  verdict: Verdict;
  passed: number;
  total: number;
  maxPoints: number | null;
  scoring: ScoringMode | null;
};

/**
 * "6.67／10 分", or null while judging, for practice (which isn't scored), and for an
 * exam whose results aren't released (src/lib/submissions.ts sends no points then).
 */
export function pointsLabel(s: Scored): string | null {
  if (!isFinal(s.verdict) || s.maxPoints === null || s.scoring === null) return null;
  return `${formatPoints(pointsFor(s.maxPoints, s.passed, s.total, s.scoring))}／${s.maxPoints} 分`;
}

/** "通過 2／3 筆測資", or null when no case ran (judging, compile or system error). */
export function casesLabel(s: Scored): string | null {
  return isFinal(s.verdict) && s.total > 0 ? `通過 ${s.passed}／${s.total} 筆測資` : null;
}
