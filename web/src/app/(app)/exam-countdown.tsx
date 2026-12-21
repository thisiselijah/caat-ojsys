"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { holdIdleLogoutUntil } from "@/lib/exam-hold";
import { examJitter } from "./refresh-at-exam-start";

const pad = (n: number) => String(n).padStart(2, "0");

function format(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/**
 * Time left in the exam. `msLeft` comes from the database's clock and is counted
 * down from when the page arrived, so a wrong clock on the student's computer
 * doesn't matter. At zero the page is refreshed (a few seconds later, at random, so the
 * whole class doesn't ask at once): the exam is over, the lock goes.
 * Until then the idle logout waits (src/lib/exam-hold.ts).
 */
export function ExamCountdown({ msLeft }: { msLeft: number }) {
  const router = useRouter();
  const [left, setLeft] = useState(msLeft);
  useEffect(() => holdIdleLogoutUntil(Date.now() + msLeft), [msLeft]);
  useEffect(() => {
    const end = performance.now() + msLeft;
    const refreshAt = -examJitter(); // ms past the end
    let refreshed = false;
    const tick = () => {
      const now = end - performance.now();
      setLeft(now);
      if (now <= refreshAt && !refreshed) {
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
      className={"font-mono text-base font-semibold tabular-nums " + (urgent ? "text-danger" : "")}
    >
      {left > 0 ? format(left) : "時間到"}
    </span>
  );
}
