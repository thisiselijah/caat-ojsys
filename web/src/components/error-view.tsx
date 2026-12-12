"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";

/**
 * Retried by itself: when the server was only away for a while (the database
 * restarting, say), the page comes back without anyone pressing a button.
 * 5 s, then twice as long each time, at most 30 s. Counted outside the component,
 * as a failed retry may mount the view anew; a minute without one starts over.
 */
const auto = { count: 0, last: 0 };
const AUTO_FIRST_S = 5;
const AUTO_MAX_S = 30;

function autoDelay() {
  if (Date.now() - auto.last > 60_000) auto.count = 0;
  // ±25 %: pages that failed together (the database came back) don't all retry in the same second.
  const base = Math.min(AUTO_FIRST_S * 2 ** auto.count, AUTO_MAX_S);
  return Math.max(1, Math.round(base * (0.75 + Math.random() * 0.5)));
}

/**
 * What a page that failed shows instead of Next's English default: what happened,
 * a retry (also automatic), and the error's id for the staff (it matches the server's log).
 */
export function ErrorView({ error, retry }: { error: unknown; retry: () => void }) {
  const [retrying, startRetry] = useTransition();
  const [left, setLeft] = useState<number | null>(null);
  // Whether the database is what's missing, or the site is busy (src/app/api/health): then say so.
  const [database, setDatabase] = useState<string | null>(null);
  useEffect(() => console.error(error), [error]);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then((h: { database?: string }) => !cancelled && setDatabase(h.database ?? null))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [error, retrying]);

  // Counts down while the tab is in view, then retries; again after a retry that failed.
  useEffect(() => {
    if (retrying) return;
    let remaining = autoDelay();
    const timer = setInterval(() => {
      if (document.hidden) return;
      remaining -= 1;
      if (remaining > 0) return setLeft(remaining);
      clearInterval(timer);
      auto.count += 1;
      auto.last = Date.now();
      setLeft(null);
      startRetry(retry);
    }, 1000);
    return () => clearInterval(timer);
  }, [error, retry, retrying]);
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
      <h2 className="text-lg font-semibold">這一頁沒有載入成功</h2>
      {database === "busy" ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          伺服器現在很忙，稍後會自己重試。已送出的提交不會遺失；這段時間按的提交存在這台電腦上，會自動送出。
        </p>
      ) : database === "down" ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          系統的資料庫暫時無法連線，恢復後這一頁會自己回來。已送出的提交不會遺失；這段時間按的提交存在這台電腦上，恢復後會自動送出。
        </p>
      ) : (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          可能是網路不穩，或伺服器暫時出了問題。程式碼草稿存在這台電腦上，重新整理不會遺失。
        </p>
      )}
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          disabled={retrying}
          onClick={() => startRetry(retry)}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          {retrying ? "重試中…" : "再試一次"}
        </button>
        <button
          type="button"
          onClick={() => location.reload()}
          className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
        >
          重新整理
        </button>
        <Link href="/" className="rounded-md px-4 py-2 text-sm text-zinc-500 hover:underline">
          回首頁
        </Link>
      </div>
      <p className="text-xs text-zinc-400" aria-live="polite">
        {retrying ? "重試中…" : left === null ? "稍後會自動重試" : `${left} 秒後自動重試`}
      </p>
      {digest && <p className="mt-4 font-mono text-xs text-zinc-400">錯誤代碼 {digest}（回報問題時請附上）</p>}
    </div>
  );
}
