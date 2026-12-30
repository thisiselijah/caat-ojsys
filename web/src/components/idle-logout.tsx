"use client";

import { unstable_rethrow } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { idleLogout } from "@/app/actions/auth";
import { clearDrafts } from "@/lib/draft-key";
import { idleLogoutHeld } from "@/lib/exam-hold";

/** Without activity for this long, the browser logs out (src/app/actions/auth.ts idleLogout). */
export const IDLE_LIMIT_MS = 20 * 60 * 1000;
/** As the screens say it. */
export const IDLE_LIMIT_MINUTES = IDLE_LIMIT_MS / 60_000;
/** A warning with a countdown this long before. */
export const IDLE_WARNING_MS = 30 * 1000;
/** Last activity in any tab of this browser, so that typing in one keeps the others in. */
const STORAGE_KEY = "oj:last-activity";
/** localStorage is written at most this often. */
const SHARE_EVERY_MS = 5000;
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"] as const;
/** idleLogout unanswered for this long (a request can hang, not only fail): decided again. */
const RETRY_AFTER_MS = 15 * 1000;

/**
 * Logs out after IDLE_LIMIT_MS without mouse, keyboard, scroll or touch, in any tab
 * of this browser, with a 30-second warning first. Any activity, the warning's
 * button included, starts the time again. Rendered for logged-in users only
 * (IdleLogoutGate). Only a browser that is open can do this: one that was closed
 * keeps its session until it expires. Not during an exam (src/lib/exam-hold.ts): the time
 * spent in it counts as activity, so the time starts again when it ends.
 *
 * A call to idleLogout that fails (database down, no network: a laptop waking up
 * before its Wi-Fi) or hangs is decided again at the next check, so the session
 * ends once the server can be reached; meanwhile the page is covered. Proved with
 * TLC in verification/IdleLogout.tla (docs/dev/testing.md, 自動登出).
 */
export function IdleLogout() {
  // null: nothing to show; a number: the countdown; "leaving": logging out.
  const [screen, setScreen] = useState<number | "leaving" | null>(null);
  const touchRef = useRef<() => void>(() => {});

  useEffect(() => {
    let last = Date.now();
    let shared = 0;
    // When idleLogout was called, while it is unanswered; null once it has failed.
    let calling: number | null = null;

    const lastActivity = () => {
      let stored = 0;
      try {
        stored = Number(localStorage.getItem(STORAGE_KEY)) || 0;
      } catch {
        // Storage blocked: this tab alone decides.
      }
      // Never later than now: a tab with a wrong clock could otherwise put the logout off.
      return Math.min(Math.max(last, stored), Date.now());
    };
    const touch = () => {
      last = Date.now();
      if (last - shared < SHARE_EVERY_MS) return;
      shared = last;
      try {
        localStorage.setItem(STORAGE_KEY, String(last));
      } catch {
        // See above.
      }
    };
    const check = () => {
      if (calling !== null && Date.now() - calling < RETRY_AFTER_MS) return;
      if (idleLogoutHeld()) {
        touch();
        calling = null;
        setScreen(null);
        return;
      }
      const idle = Date.now() - lastActivity();
      if (idle >= IDLE_LIMIT_MS) {
        const call = (calling = Date.now());
        clearDrafts(); // the login screen does too, but the redirect may never arrive
        setScreen("leaving");
        startTransition(async () => {
          try {
            await idleLogout();
          } catch (error) {
            unstable_rethrow(error); // the redirect to the login page: it worked
            if (calling === call) calling = null; // failed: the next check decides again
          }
        });
        return;
      }
      calling = null;
      setScreen(idle >= IDLE_LIMIT_MS - IDLE_WARNING_MS ? Math.ceil((IDLE_LIMIT_MS - idle) / 1000) : null);
    };

    touchRef.current = () => {
      touch();
      check();
    };
    touch(); // opening a page is activity
    for (const type of ACTIVITY) window.addEventListener(type, touch, { capture: true, passive: true });
    // Background tabs get their timers slowed down: look again as soon as one is shown.
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, 1000);
    return () => {
      for (const type of ACTIVITY) window.removeEventListener(type, touch, { capture: true });
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, []);

  if (screen === null) return null;
  if (screen === "leaving") {
    // Covers the page until the login page comes, which may take until the server can be reached.
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background p-6">
        <p role="status" className="text-sm text-zinc-600 dark:text-zinc-300">
          已經 {IDLE_LIMIT_MINUTES} 分鐘沒有操作，正在登出…
        </p>
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6">
      <div
        role="alertdialog"
        aria-labelledby="idle-title"
        aria-describedby="idle-text"
        className="w-full max-w-sm rounded-lg border border-zinc-200 bg-background p-6 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
      >
        <h2 id="idle-title" className="text-lg font-semibold">
          即將自動登出
        </h2>
        <p id="idle-text" className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
          已經將近 {IDLE_LIMIT_MINUTES} 分鐘沒有操作，<span className="font-semibold tabular-nums text-danger">{screen}</span>{" "}
          秒後會自動登出。
        </p>
        <button
          type="button"
          autoFocus
          onClick={() => touchRef.current()}
          className="mt-5 w-full rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          繼續使用
        </button>
      </div>
    </div>
  );
}
