import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getSession } from "@/lib/session";

/**
 * The logged-in user, or null. The cookie only holds the user id; identity is
 * read from the DB so changes (or deleted accounts) take effect immediately.
 * Wrapped in React `cache` so it runs once per request.
 *
 * Reads cookies, so callers must render inside <Suspense>.
 */
export const getCurrentUser = cache(async () => {
  const session = await getSession();
  if (!session) return null;

  const [user] = await db
    .select({ id: users.id, account: users.account, identity: users.identity })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);

  return user ?? null;
});

export const identityLabels = {
  student: "學生",
  teacher: "教師",
  ta: "助教",
} as const;

/** Identities allowed into /dashboard. */
const STAFF = ["teacher", "ta"] as const;

export function isStaff(identity: string): boolean {
  return (STAFF as readonly string[]).includes(identity);
}

/**
 * Use at the top of every dashboard page and staff-only Server Action.
 * Redirects to /login when logged out, and to / for students.
 */
export async function requireStaff() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!isStaff(user.identity)) redirect("/");
  return user;
}

/** Teachers only (e.g. system settings). Logged out → /login, others → /. */
export async function requireTeacher() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.identity !== "teacher") redirect("/");
  return user;
}
