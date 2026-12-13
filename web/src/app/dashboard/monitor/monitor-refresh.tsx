"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const INTERVAL_MS = 5000;
/** Three refreshes missed: say the figures may be old. */
const STALE_AFTER_MS = 15_000;

const clock = new Intl.DateTimeFormat("zh-TW", { timeStyle: "medium", hourCycle: "h23", timeZone: "Asia/Taipei" });

/**
 * `serverNow` null: the page could not reach the database, and has no figures.
 *
 * Reloads the monitor while someone is looking at it, and says when it last got through.
 * A refresh that fails (the site down, the network gone) changes nothing on the page, so
 * the figures would look current: past STALE_AFTER_MS without a new `serverNow`, it warns.
 * Measured on this computer's clock from when each answer arrived, not against the server's.
 *
 * A refresh that can't reach the site makes Next load the page the plain way, and the
 * browser then shows its own "no connection" page, which never comes back by itself: in
 * the middle of an exam. So it asks for a small static file first, and refreshes only
 * when that gets through.
 */
export function MonitorRefresh({ serverNow }: { serverNow: number | null }) {
  const router = useRouter();
  const arrived = useRef(0);
  const [stale, setStale] = useState(false);
  // A new answer clears the warning at once, not at the next tick.
  const [shown, setShown] = useState(serverNow);
  if (shown !== serverNow) {
    setShown(serverNow);
    setStale(false);
  }

  useEffect(() => {
    arrived.current = Date.now();
  }, [serverNow]);

  useEffect(() => {
    const reload = async () => {
      if (document.visibilityState !== "visible") return;
      // Is the site there at all? /api/health answers whenever it is, the database down or not.
      const reachable = await fetch("/api/health", { cache: "no-store" }).then(
        (r) => r.ok,
        () => false,
      );
      if (reachable) router.refresh();
    };
    // The page may come back from the router's cache, so don't wait for the first tick.
    void reload();
    const timer = setInterval(() => {
      void reload();
      // Hidden, it doesn't refresh on purpose: nothing to warn about.
      if (document.visibilityState === "visible") setStale(Date.now() - arrived.current > STALE_AFTER_MS);
    }, INTERVAL_MS);
    document.addEventListener("visibilitychange", reload);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", reload);
    };
  }, [router]);

  // The database is down (page.tsx DatabaseDown): no figures, just keep trying.
  if (serverNow === null) return <p className="text-xs text-zinc-500">每 5 秒重試</p>;
  return stale ? (
    <p role="alert" className="text-xs font-medium tabular-nums text-danger">
      資料停在 {clock.format(new Date(serverNow))}，可能已過時：連不上網站，請檢查網路或網站是否還在執行
    </p>
  ) : (
    <p className="text-xs tabular-nums text-zinc-500">更新於 {clock.format(new Date(serverNow))}，每 5 秒更新</p>
  );
}
