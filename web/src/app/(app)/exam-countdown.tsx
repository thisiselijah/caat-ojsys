"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const pad = (n: number) => String(n).padStart(2, "0");

function format(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/**
 * Time left in the exam. `msLeft` comes from the database's clock and is counted
 * down from when the page arrived, so a wrong clock on the student's computer
 * doesn't matter. At zero the page is refreshed: the exam is over, the lock goes.
 */
export function ExamCountdown({ msLeft }: { msLeft: number }) {
  const router = useRouter();
  const [left, setLeft] = useState(msLeft);
  useEffect(() => {
    const end = performance.now() + msLeft;
    let refreshed = false;
    const tick = () => {
      const now = end - performance.now();
      setLeft(now);
      if (now <= 0 && !refreshed) {
        refreshed = true;
        router.refresh();
      }
    };
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [msLeft, router]);

  const urgent = left < 5 * 60 * 1000;
  return (
    <span
      role="timer"
      aria-label="考試剩餘時間"
      className={"font-mono text-base font-semibold tabular-nums " + (urgent ? "text-red-600 dark:text-red-400" : "")}
    >
      {left > 0 ? format(left) : "時間到"}
    </span>
  );
}
