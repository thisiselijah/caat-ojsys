import "server-only";
import { createHash } from "node:crypto";
import { eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { loginThrottles } from "@/db/schema";

const MAX_ATTEMPTS = 10;
const WINDOW_MINUTES = 15;

export const LOCKED_MESSAGE = `密碼錯誤次數過多，請 ${WINDOW_MINUTES} 分鐘後再試`;

export const throttleKeys = {
  /** Sign-ins from browsers that haven't signed in as this user. */
  user: (id: number) => `user:${id}`,
  device: (id: string) => `device:${id}`,
  /** The "current password" box of /password. */
  change: (id: number) => `change:${id}`,
  // Accounts that don't exist are throttled alike, so the answer doesn't tell them apart.
  unknown: (account: string) => `unknown:${createHash("sha256").update(account.toLowerCase()).digest("hex")}`,
};

/**
 * Counts an attempt and says whether it may go on. A success clears the count.
 * In the database, so it holds across restarts and several web processes.
 */
export async function allowAttempt(key: string): Promise<boolean> {
  const windowStart = sql`now() - make_interval(mins => ${WINDOW_MINUTES})`;
  await db.delete(loginThrottles).where(lt(loginThrottles.startedAt, windowStart));
  const [row] = await db
    .insert(loginThrottles)
    .values({ key, attempts: 1 })
    .onConflictDoUpdate({
      target: loginThrottles.key,
      set: { attempts: sql`least(${loginThrottles.attempts} + 1, ${MAX_ATTEMPTS + 1})` },
    })
    .returning({ attempts: loginThrottles.attempts });
  return row.attempts <= MAX_ATTEMPTS;
}

export async function clearAttempts(key: string): Promise<void> {
  await db.delete(loginThrottles).where(eq(loginThrottles.key, key));
}

/** For a new password: the counts of the old one no longer matter. */
export const keysOfUser = (id: number) => inArray(loginThrottles.key, [throttleKeys.user(id), throttleKeys.change(id)]);
