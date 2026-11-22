import "server-only";

// 測試 skips the queue, so it is held back here: the sandbox is the one submissions are
// judged in. Per web process, which is all there is of the web app today.
const MAX_RUNNING = 4;
const MAX_WAITING = 40;
const MAX_WAIT_MS = 15_000;
const COOLDOWN_MS = 2000;

type State = { running: number; waiting: ((got: boolean) => void)[]; busy: Set<number>; resting: Set<number> };

// Survives hot reloads in development, like the pool in db/index.ts.
const globals = globalThis as unknown as { testSlots?: State };
const state = (globals.testSlots ??= { running: 0, waiting: [], busy: new Set(), resting: new Set() });

export type Refusal = { refused: string };

/** Runs `work` once it's this user's turn, or says why not. */
export async function withTestSlot<T>(userId: number, work: () => Promise<T>): Promise<T | Refusal> {
  if (state.busy.has(userId)) return { refused: "上一次測試還在進行，請稍候" };
  if (state.resting.has(userId)) return { refused: "測試太頻繁，請稍候 2 秒" };
  state.busy.add(userId);
  try {
    if (!(await takeSlot())) return { refused: "現在測試的人太多，請稍後再試" };
    try {
      return await work();
    } finally {
      state.resting.add(userId);
      setTimeout(() => state.resting.delete(userId), COOLDOWN_MS);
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
