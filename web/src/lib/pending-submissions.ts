/**
 * Presses of 提交 that have no answer yet, and the answers that came in, in localStorage:
 * every tab of the site, on any page, sends what is pending (src/components/
 * pending-submissions.tsx) until the server answers, and the editor shows the answer
 * whichever tab got it. With the key in each press, the server gives every request for
 * a press the same answer (submitSolution), so sending one again is always safe.
 * Modelled in verification/Outage.tla (design "fixed").
 */
import type { SubmitResult } from "@/app/(app)/problems/[id]/actions";

export type PendingSubmission = {
  key: string;
  problemId: number;
  assignmentId: number | null;
  language: string;
  code: string;
  pressedAt: number;
  /** Requests that got no answer (the server or the network away). */
  failures: number;
};

export type SubmitAnswer = {
  key: string;
  problemId: number;
  result: SubmitResult;
  at: number;
  /** It waited: the student may have moved on, so the banner tells them too. */
  late: boolean;
};

const PENDING = "oj:pending-submissions";
const ANSWERS = "oj:submit-answers";
const CHANGED = "oj:pending-submissions-changed";
/** Unsent after this, a press is dropped: the server keeps answers a day (actions.ts KEY_KEPT). */
export const PENDING_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const ANSWER_KEPT_MS = 30 * 60 * 1000;

function read<T>(name: string): T[] {
  try {
    const value = JSON.parse(localStorage.getItem(name) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function write(name: string, value: unknown[]) {
  try {
    localStorage.setItem(name, JSON.stringify(value));
  } catch {
    // Storage full or off: this tab still sends what it holds in this round.
  }
  window.dispatchEvent(new Event(CHANGED));
}

export const readPending = () => read<PendingSubmission>(PENDING);
export const readAnswers = () => read<SubmitAnswer>(ANSWERS).filter((a) => Date.now() - a.at < ANSWER_KEPT_MS);

/** A random key (crypto.randomUUID needs https, which the site has; this doesn't). */
export function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function addPending(p: Omit<PendingSubmission, "pressedAt" | "failures">) {
  write(PENDING, [...readPending(), { ...p, pressedAt: Date.now(), failures: 0 }]);
}

export function noteFailure(key: string) {
  write(PENDING, readPending().map((p) => (p.key === key ? { ...p, failures: p.failures + 1 } : p)));
}

/** The server answered `p` (or it was given up): no longer pending, and the answer is kept a while. */
export function settle(p: PendingSubmission, result: SubmitResult) {
  if (!readPending().some((q) => q.key === p.key)) return; // another tab got there first
  write(ANSWERS, [
    ...readAnswers().filter((a) => a.key !== p.key),
    { key: p.key, problemId: p.problemId, result, at: Date.now(), late: p.failures > 0 },
  ]);
  write(PENDING, readPending().filter((q) => q.key !== p.key));
}

export function dismissAnswer(key: string) {
  write(ANSWERS, readAnswers().filter((a) => a.key !== key));
}

/** Calls `fn` whenever this tab or another one changes either list. */
export function onPendingChange(fn: () => void): () => void {
  const storage = (e: StorageEvent) => {
    if (e.key === PENDING || e.key === ANSWERS) fn();
  };
  window.addEventListener(CHANGED, fn);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(CHANGED, fn);
    window.removeEventListener("storage", storage);
  };
}
