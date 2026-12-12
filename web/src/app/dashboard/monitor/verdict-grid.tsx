import type { Verdict } from "@/db/schema";
import { verdictInfo } from "@/lib/verdicts";

const CELLS = 200;

/** A fixed order, so a colour stays in its place from one refresh to the next. */
const ORDER = ["AC", "WA", "TLE", "MLE", "OLE", "RE", "CE", "SE"] as const satisfies Verdict[];

/** Fills: the verdict badges' hues (lib/verdicts.ts), the three limits on three steps of one. */
const fill: Record<(typeof ORDER)[number], string> = {
  AC: "bg-success-solid",
  WA: "bg-danger-solid",
  TLE: "bg-warning-solid",
  MLE: "bg-warning-line",
  OLE: "bg-warning-strong",
  RE: "bg-purple-400 dark:bg-purple-500",
  CE: "bg-zinc-400 dark:bg-zinc-500",
  SE: "bg-zinc-900 dark:bg-zinc-100",
};

/**
 * Cells per verdict, CELLS in all: largest remainder, and at least one for any that
 * happened, so a single SE among thousands still shows.
 */
export function allocate(counts: number[], cells = CELLS): number[] {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return counts.map(() => 0);
  const exact = counts.map((n) => (n / total) * cells);
  const out = counts.map((n, i) => (n > 0 ? Math.max(1, Math.floor(exact[i])) : 0));
  let left = cells - out.reduce((a, b) => a + b, 0);
  const byRemainder = counts
    .map((n, i) => ({ i, r: exact[i] - out[i], n }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.r - a.r);
  for (let k = 0; left > 0; k++, left--) out[byRemainder[k % byRemainder.length].i]++;
  // Too many from the minimum of one: take them back from the largest.
  for (; left < 0; left++) out[out.indexOf(Math.max(...out))]--;
  return out;
}

export function VerdictGrid({ verdicts }: { verdicts: { verdict: Verdict; n: number }[] }) {
  const counts = ORDER.map((v) => verdicts.find((x) => x.verdict === v)?.n ?? 0);
  const total = counts.reduce((a, b) => a + b, 0);
  // Few: a cell per submission, so ten all-AC submissions are ten cells, not a grid of green.
  // From CELLS on: shares, each cell 0.5%.
  const perSubmission = total <= CELLS;
  const cells = (perSubmission ? counts : allocate(counts)).flatMap((k, i) => Array.from({ length: k }, () => ORDER[i]));
  const percent = (n: number) => {
    const p = (n / total) * 100;
    return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
  };

  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-4 rounded-xl border border-zinc-200 p-4 lg:flex-nowrap dark:border-zinc-800">
      {/* The legend is the data; the grid repeats it. */}
      <div className="flex flex-col gap-2">
        <div aria-hidden className="grid grid-cols-[repeat(20,0.625rem)] gap-0.5">
          {cells.map((v, i) => (
            <i
              key={i}
              title={`${v} ${counts[ORDER.indexOf(v)]}`}
              style={{ animationDelay: `${i * 3}ms` }}
              className={`size-2.5 rounded-[3px] transition-colors duration-700 motion-safe:animate-pop-in ${fill[v]}`}
            />
          ))}
        </div>
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{perSubmission ? "一格是一筆提交" : "一格是 0.5%"}</p>
      </div>
      {/* One grid for all rows (subgrid), so the numbers line up right in their own column. */}
      <ul aria-label="過去 24 小時的結果" className="grid grid-cols-[auto_auto_auto_auto_auto] items-center gap-x-2 gap-y-1 text-sm">
        {ORDER.map((v, i) =>
          counts[i] > 0 ? (
            <li key={v} className="col-span-5 grid grid-cols-subgrid items-center">
              <i aria-hidden className={`size-2.5 rounded-[3px] ${fill[v]}`} />
              <span className="font-medium">{v}</span>
              <span className="text-zinc-500 dark:text-zinc-400">{verdictInfo[v].label}</span>
              <span className="pl-4 text-right tabular-nums">{counts[i]}</span>
              <span className="pl-2 text-right text-xs text-zinc-500 tabular-nums dark:text-zinc-400">{percent(counts[i])}</span>
            </li>
          ) : null,
        )}
        <li className="col-span-5 mt-1 grid grid-cols-subgrid border-t border-zinc-200 pt-1 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
          <span className="col-span-3">共</span>
          <span className="text-right tabular-nums">{total}</span>
        </li>
      </ul>
    </div>
  );
}
