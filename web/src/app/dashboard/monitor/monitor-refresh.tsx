"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const INTERVAL_MS = 5000;

/** Reloads the monitor while someone is looking at it. */
export function MonitorRefresh() {
  const router = useRouter();
  useEffect(() => {
    const reload = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    // The page may come back from the router's cache, so don't wait for the first tick.
    reload();
    const timer = setInterval(reload, INTERVAL_MS);
    document.addEventListener("visibilitychange", reload);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", reload);
    };
  }, [router]);
  return null;
}
