"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Pages that reload when an exam starts or ends wait this much longer, at random (0 to
 * this), so a class that has the same page open doesn't ask the server all at once.
 */
export const EXAM_REFRESH_JITTER_MS = 2_000;
export const examJitter = () => Math.random() * EXAM_REFRESH_JITTER_MS;

/** setTimeout can't wait longer than 2^31 − 1 ms (24.8 days); a page isn't open that long. */
const MAX_WAIT_MS = 2 ** 31 - 1 - EXAM_REFRESH_JITTER_MS;

/**
 * On a page that shows when an exam starts: once the soonest of them has (plus the
 * jitter), the page is fetched again, so the student finds the exam open (or is taken
 * into it) without reloading. `msUntil` is from the database's clock (src/lib/student.ts
 * examStartsIn), counted from when the page arrived, so the student's clock doesn't
 * matter. Asks nothing in between; renders nothing. The end is the countdown's
 * (exam-countdown.tsx).
 */
export function RefreshAtExamStart({ msUntil }: { msUntil: number[] }) {
  const router = useRouter();
  const soonest = Math.min(...msUntil.filter((ms) => ms > 0));

  useEffect(() => {
    if (!Number.isFinite(soonest) || soonest > MAX_WAIT_MS) return;
    const timer = setTimeout(() => router.refresh(), soonest + examJitter());
    return () => clearTimeout(timer);
  }, [soonest, router]);

  return null;
}
