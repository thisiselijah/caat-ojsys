"use client";

import { useState } from "react";

type Minute = { t: number; submitted: number; median: number | null };

const hhmm = new Intl.DateTimeFormat("zh-TW", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Taipei" });

function seconds(x: number): string {
  return x < 10 ? `${x.toFixed(1)} 秒` : `${Math.round(x)} 秒`;
}

/** A round top for the axis: 1, 2, 5 × 10ⁿ, never below `floor`. */
function niceMax(max: number, floor: number): number {
  const top = Math.max(max, floor);
  const step = 10 ** Math.floor(Math.log10(top));
  return [1, 2, 5, 10].map((m) => m * step).find((n) => n >= top)!;
}

/**
 * The last hour, a column per minute, in two charts on one time axis (two measures, two
 * scales: never one chart with two axes). Pointing at a minute highlights it in both and
 * says its figures; the table under them holds every value.
 */
export function UsageChart({ minutes }: { minutes: Minute[] }) {
  const [at, setAt] = useState<number | null>(null);
  const submittedTop = niceMax(Math.max(...minutes.map((m) => m.submitted)), 5);
  const medianTop = niceMax(Math.max(...minutes.map((m) => m.median ?? 0)), 10);
  const picked = at === null ? null : minutes[at];
  const total = minutes.reduce((n, m) => n + m.submitted, 0);

  return (
    <div className="flex flex-col gap-3">
      <p aria-live="polite" className="min-h-5 text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
        {picked
          ? `${hhmm.format(picked.t)}　提交 ${picked.submitted} 筆　提交到出結果（中位數）${picked.median === null ? "—" : seconds(picked.median)}`
          : `這 ${minutes.length} 分鐘共 ${total} 筆提交。指著任一分鐘看數字。`}
      </p>
      <Columns
        title="每分鐘提交數"
        top={submittedTop}
        unit="筆"
        values={minutes.map((m) => m.submitted)}
        at={at}
        onAt={setAt}
      />
      <Columns
        title="提交到出結果（每分鐘的中位數）"
        top={medianTop}
        unit="秒"
        values={minutes.map((m) => m.median)}
        at={at}
        onAt={setAt}
      />
      <div className="flex justify-between pl-10 text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
        {minutes
          .filter((_, i) => i % 15 === 0 || i === minutes.length - 1)
          .map((m) => (
            <span key={m.t}>{hhmm.format(m.t)}</span>
          ))}
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-zinc-500 dark:text-zinc-400">以表格檢視</summary>
        <div className="mt-2 max-h-64 overflow-y-auto rounded-md border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-1.5 font-medium">時間</th>
                <th className="px-3 py-1.5 text-right font-medium">提交</th>
                <th className="px-3 py-1.5 text-right font-medium">提交到出結果（中位數）</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
              {minutes.toReversed().map((m) => (
                <tr key={m.t}>
                  <td className="px-3 py-1">{hhmm.format(m.t)}</td>
                  <td className="px-3 py-1 text-right">{m.submitted}</td>
                  <td className="px-3 py-1 text-right">{m.median === null ? "—" : seconds(m.median)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** One chart: a column per minute from a shared baseline; a minute without a value draws nothing. */
function Columns({
  title,
  top,
  unit,
  values,
  at,
  onAt,
}: {
  title: string;
  top: number;
  unit: string;
  values: (number | null)[];
  at: number | null;
  onAt: (i: number | null) => void;
}) {
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-xs text-zinc-600 dark:text-zinc-300">{title}</figcaption>
      <div className="flex gap-2">
        {/* Y axis: the top and zero, the values between go to the hover line and the table. */}
        <div className="flex h-24 w-8 shrink-0 flex-col justify-between text-right text-[10px] leading-none tabular-nums text-zinc-500 dark:text-zinc-400">
          <span>
            {top} {unit}
          </span>
          <span>0</span>
        </div>
        <div
          className="relative flex h-24 flex-1 items-end border-b border-zinc-300 dark:border-zinc-700"
          onMouseLeave={() => onAt(null)}
        >
          {/* Hairline at the top value. */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-t border-zinc-100 dark:border-zinc-800" />
          {values.map((v, i) => (
            <div
              key={i}
              onMouseEnter={() => onAt(i)}
              className={`flex h-full flex-1 items-end justify-center ${at === i ? "bg-zinc-100 dark:bg-zinc-800/70" : ""}`}
            >
              {v !== null && v > 0 && (
                <div
                  className="w-[70%] max-w-6 rounded-t-[3px] bg-sky-600 dark:bg-sky-400"
                  // At least 2px, so one submission doesn't vanish next to a busy minute.
                  style={{ height: `max(2px, ${Math.min(v / top, 1) * 100}%)` }}
                />
              )}
            </div>
          ))}
        </div>
      </div>
    </figure>
  );
}
