"use client";

import { useEffect, useRef, useState } from "react";
import type { Verdict } from "@/db/schema";
import { isFinal, verdictHint, verdictInfo } from "@/lib/verdicts";

/** Long enough that sweeping the pointer down a table doesn't flash every row. */
const SHOW_AFTER_MS = 100;

/**
 * A verdict as its letters ("AC", "WA"…); pointing at it (or focusing it) shows what
 * they stand for and mean (verdictHint). Not judged yet: 「等待 Judge」, 「Judge 中」.
 *
 * The box is position: fixed, placed under the letters when it opens: the tables it
 * sits in scroll, and would clip a box positioned inside them. Scrolling closes it.
 */
export function VerdictBadge({ verdict, size = "sm" }: { verdict: Verdict; size?: "sm" | "lg" }) {
  const info = verdictInfo[verdict];
  const box =
    `inline-block rounded font-medium whitespace-nowrap ${info.className} ` +
    (size === "lg" ? "px-2.5 py-1 text-base" : "px-1.5 py-0.5 text-xs");
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", close, { capture: true });
  }, [at]);
  useEffect(() => () => clearTimeout(timer.current), []);

  if (!isFinal(verdict)) return <span className={box}>{info.label}</span>;

  const open = (el: HTMLElement) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const r = el.getBoundingClientRect();
      setAt({ left: r.left, top: r.bottom + 4 });
    }, SHOW_AFTER_MS);
  };
  const close = () => {
    clearTimeout(timer.current);
    setAt(null);
  };

  return (
    <abbr
      tabIndex={0}
      onMouseEnter={(e) => open(e.currentTarget)}
      onMouseLeave={close}
      onFocus={(e) => open(e.currentTarget)}
      onBlur={close}
      className={`${box} cursor-help no-underline outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20 dark:focus-visible:ring-zinc-100/20`}
    >
      {verdict}
      {/* For screen readers, and what the box shows. */}
      <span className="sr-only">（{verdictHint(verdict)}）</span>
      {at && (
        <span
          aria-hidden
          style={{ left: at.left, top: at.top }}
          className="pointer-events-none fixed z-50 rounded-md border border-zinc-200 bg-background px-2 py-1 text-xs font-normal text-zinc-700 shadow-lg dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
        >
          {verdictHint(verdict)}
        </span>
      )}
    </abbr>
  );
}
