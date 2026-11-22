"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the current page every `ms` while `active` (a submission is still being judged). */
export function AutoRefresh({ active, ms = 1500 }: { active: boolean; ms?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), ms);
    return () => clearInterval(timer);
  }, [active, ms, router]);
  return null;
}
