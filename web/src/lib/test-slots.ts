import "server-only";
import os from "node:os";
import type { Meter } from "@/lib/go-judge";

// 測試 skips the queue, so it is held back here: the sandbox is the one submissions are
// judged in. Per web process, which is all there is of the web app today.
//
// go-judge serves tests and judging alike, first come first served. Tests get one slot
// less than it has, so that programs that only wait (sleep) can't stop the judging
// (verification/SharedSandbox.tla). With a single slot they take turns with it.
const MAX_RUNNING = Math.max(1, Math.min(4, judgeSlots() - 1));
const MAX_WAITING = 40;
const MAX_WAIT_MS = 15_000;
/** After a test: as long as its programs ran, at least this. So nobody holds a slot more than half the time. */
const COOLDOWN_MS = 2000;

/**
 * How many programs go-judge runs at once. It doesn't tell: JUDGE_PARALLELISM as given to
 * it, or else its default on this machine (the same sum as in worker/go-judge.Dockerfile).
 */
function judgeSlots(): number {
  const given = Number(process.env.JUDGE_PARALLELISM);
  if (Number.isInteger(given) && given > 0) return given;
  return Math.max(1, Math.min(os.availableParallelism() - 1, Math.floor(os.totalmem() / 2 ** 30) - 1));
}

/** `resting`: until when (ms), per user. */
type State = { running: number; waiting: ((got: boolean) => void)[]; busy: Set<number>; resting: Map<number, number> };

// Survives hot reloads in development, like the pool in db/index.ts.
const globals = globalThis as unknown as { testQueue?: State };
const state: State = (globals.testQueue ??= { running: 0, waiting: [], busy: new Set(), resting: new Map() });

export type Refusal = { refused: string };

/** Runs `work` once it's this user's turn, or says why not. `work` meters what it runs. */
export async function withTestSlot<T>(userId: number, work: (meter: Meter) => Promise<T>): Promise<T | Refusal> {
  if (state.busy.has(userId)) return { refused: "上一次測試還在進行，請稍候" };
  const until = state.resting.get(userId);
  if (until !== undefined) {
    return { refused: `測試太頻繁，請稍候 ${Math.max(1, Math.ceil((until - Date.now()) / 1000))} 秒` };
  }
  state.busy.add(userId);
  try {
    if (!(await takeSlot())) return { refused: "現在測試的人太多，請稍後再試" };
    const meter: Meter = { ranMs: 0 };
    try {
      return await work(meter);
    } finally {
      const rest = Math.max(COOLDOWN_MS, meter.ranMs);
      state.resting.set(userId, Date.now() + rest);
      setTimeout(() => state.resting.delete(userId), rest);
      passSlotOn();
    }
  } finally {
    state.busy.delete(userId);
  }
}

function takeSlot(): Promise<boolean> {
  if (state.running < MAX_RUNNING) {
    state.running++;
    return Promise.resolve(true);
  }
  if (state.waiting.length >= MAX_WAITING) return Promise.resolve(false);
  return new Promise((resolve) => {
    const turn = (got: boolean) => {
      clearTimeout(timer);
      resolve(got);
    };
    const timer = setTimeout(() => {
      state.waiting.splice(state.waiting.indexOf(turn), 1);
      resolve(false);
    }, MAX_WAIT_MS);
    state.waiting.push(turn);
  });
}

/** Straight to whoever waited longest, so that a newcomer can't slip in between. */
function passSlotOn() {
  const next = state.waiting.shift();
  if (next) next(true);
  else state.running--;
}
