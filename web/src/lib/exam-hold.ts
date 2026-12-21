// During an exam the idle logout waits (src/components/idle-logout.tsx): thinking for ten
// minutes without touching mouse or keyboard is no reason to be logged out, and the logout
// clears every code draft (verification/ExamDrafts.tla). Usable in client components.
//
// The exam's end, as the banner's countdown last saw it (src/app/(app)/exam-countdown.tsx),
// in localStorage: every tab of the browser sees it, and it holds through a database outage,
// when the banner can't be shown. A later end (more time) is written by the next render; an
// earlier one (ended sooner) only shortens the hold at the next render, so it errs on waiting.

const KEY = "oj:exam-until";

/** The exam ends at `endMs` (this browser's clock). */
export function holdIdleLogoutUntil(endMs: number): void {
  try {
    localStorage.setItem(KEY, String(Math.round(endMs)));
  } catch {
    // Storage blocked: no hold, and no drafts to lose either.
  }
}

/** Whether the idle logout must wait: an exam is on. */
export function idleLogoutHeld(now = Date.now()): boolean {
  try {
    return now < (Number(localStorage.getItem(KEY)) || 0);
  } catch {
    return false;
  }
}

/** At logout and on the login screen: the next person at this computer isn't in that exam. */
export function releaseIdleLogoutHold(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}
