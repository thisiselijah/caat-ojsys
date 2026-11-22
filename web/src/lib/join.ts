import "server-only";
import { and, eq } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { courseMembers, type Identity } from "@/db/schema";

/**
 * Whether proving the mailbox of an existing account lets its owner set a new
 * password: yes, for an account someone else made (they know its password).
 * Never for teachers and TAs: their account name needn't be their mailbox, so
 * that would hand the account to whoever has a mailbox of the same name.
 */
export async function claimsAccount(
  conn: Tx | typeof db,
  user: { id: number; identity: Identity; emailVerified: boolean },
): Promise<boolean> {
  if (user.emailVerified || user.identity === "teacher") return false;
  const [ta] = await conn
    .select({ courseId: courseMembers.courseId })
    .from(courseMembers)
    .where(and(eq(courseMembers.userId, user.id), eq(courseMembers.role, "ta")))
    .limit(1);
  return !ta;
}
