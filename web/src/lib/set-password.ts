import "server-only";
import { eq, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { loginThrottles, passwordResets, users } from "@/db/schema";
import { keysOfUser } from "@/lib/throttle";

/**
 * Stores a new password and everything that follows from one: older sessions and
 * devices stop counting, reset links stop working, a lock is lifted.
 * The caller holds the lock on the user's row.
 */
export async function setPassword(tx: Tx, userId: number, passwordHash: string) {
  const [user] = await tx
    .update(users)
    .set({ password: passwordHash, sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, userId))
    .returning({ id: users.id, sessionVersion: users.sessionVersion });
  await tx.delete(passwordResets).where(eq(passwordResets.userId, userId));
  await tx.delete(loginThrottles).where(keysOfUser(userId));
  return user;
}
