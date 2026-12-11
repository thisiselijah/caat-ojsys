"use client";

import Link from "next/link";
import { useEffect, useTransition } from "react";

/**
 * What a page that failed shows instead of Next's English default: what happened,
 * a retry, and the error's id for the staff (it matches the server's log).
 */
export function ErrorView({ error, retry }: { error: unknown; retry: () => void }) {
  const [retrying, startRetry] = useTransition();
  useEffect(() => console.error(error), [error]);
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
      <h2 className="text-lg font-semibold">這一頁沒有載入成功</h2>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        可能是網路不穩，或伺服器暫時出了問題。程式碼草稿存在這台電腦上，重新整理不會遺失。
      </p>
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
      {digest && <p className="mt-4 font-mono text-xs text-zinc-400">錯誤代碼 {digest}（回報問題時請附上）</p>}
    </div>
  );
}
