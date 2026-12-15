import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { assignments, revokedSessions, users, type Identity } from "@/db/schema";
import { clientIp } from "@/lib/client-ip";
import { examLock, openExamsFor, problemHeldBack } from "@/lib/exam";
import { noteClient } from "@/lib/shared-networks";
import { getSession } from "@/lib/session";

// Who may do what:
//   teacher               everything, in every course
//   TA (course role 'ta') in that course: assignments, student roster, submissions
//                         plus the problem bank, which all staff share
//   teacher only          courses themselves, who is a TA, accounts, settings, monitor
// Every page and Server Action asks here. Hiding a button protects nothing.

/** SQL: the courses the user is a TA of. For queries on `users`. */
export const taCourseIdsSql = sql<number[]>`coalesce((
  SELECT array_agg(m.course_id) FROM course_members AS m WHERE m.user_id = users.id AND m.role = 'ta'
), '{}')`;

/**
 * The logged-in user, or null. The cookie only holds the user id, session
 * version and session id; the rest is read from the DB so changes (a new
 * password, a logout, a TA appointed or removed, a deleted account) take effect
 * immediately.
 * Wrapped in React `cache` so it runs once per request.
 *
 * Reads cookies, so callers must render inside <Suspense>.
 */
export const getCurrentUser = cache(async () => {
  const session = await getSession();
  if (!session) return null;

  const [row] = await db
    .select({
      id: users.id,
      account: users.account,
      identity: users.identity,
      taCourseIds: taCourseIdsSql,
      activeSession: users.activeSession,
    })
    .from(users)
    .where(
      and(
        eq(users.id, session.userId),
        eq(users.sessionVersion, session.version),
        // Logged out (src/lib/session.ts deleteSession): this token is dead, copies included.
        session.sid
          ? sql`NOT EXISTS (SELECT 1 FROM ${revokedSessions} WHERE ${revokedSessions.sid} = ${session.sid})`
          : undefined,
      ),
    )
    .limit(1);
  if (!row) return null;
  const { activeSession, ...user } = row;

  // During an exam only the latest login counts: the account signed in somewhere
  // else since this session began, so this one is out (src/lib/exam.ts).
  if (session.sid !== activeSession && (await openExamsFor(user.id)).length > 0) return null;

  const ip = await clientIp();
  if (ip) noteClient(ip, user.id);
  return user;
});

/**
 * Whether this browser holds the account's latest login, the only one valid during
 * an exam (as getCurrentUser decides, for a moment other than now: the submit action's).
 */
export async function isLatestLogin(userId: number): Promise<boolean> {
  const session = await getSession();
  const [row] = await db.select({ activeSession: users.activeSession }).from(users).where(eq(users.id, userId));
  return session !== null && row !== undefined && session.sid === row.activeSession;
}

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;
type Roles = { identity: Identity; taCourseIds: number[] };

export function isTeacher(user: Pick<Roles, "identity">): boolean {
  return user.identity === "teacher";
}

/** A teacher, or a TA of any course: gets the dashboard and the problem bank. Says nothing about a course. */
export function isStaff(user: Roles): boolean {
  return isTeacher(user) || user.taCourseIds.length > 0;
}

export function canManageCourse(user: Roles, courseId: number): boolean {
  return isTeacher(user) || user.taCourseIds.includes(courseId);
}

export function userLabel(user: Roles): string {
  return isTeacher(user) ? "教師" : isStaff(user) ? "助教" : "學生";
}

// Use one of these at the top of every dashboard page and action.
// Whoever isn't allowed goes to / (the menu, or the login when logged out).

/**
 * A TA who is a student of a course whose exam is going on is that student first: no
 * dashboard until it ends, so neither the bank nor the allowed IPs can be gone around
 * (verification/ExamVisibility.tla). Teachers are never locked.
 */
async function outsideExam(user: CurrentUser) {
  if (isTeacher(user)) return;
  const lock = await examLock(user.id);
  if (lock) redirect(lock.home);
}

/** For what all staff share: the course list and the problem bank. */
export async function requireStaff() {
  const user = await getCurrentUser();
  if (!user || !isStaff(user)) redirect("/");
  await outsideExam(user);
  return user;
}

/**
 * For one problem of the bank: staff, and not a problem held back from them (an exam
 * not yet started, of a course where they are a student: src/lib/exam.ts heldBackSql).
 */
export async function requireProblemStaff(problemId: number) {
  const user = await requireStaff();
  if (!isTeacher(user) && (!Number.isInteger(problemId) || (await problemHeldBack(user.id, problemId)))) redirect("/");
  return user;
}

export async function requireTeacher() {
  const user = await getCurrentUser();
  if (!user || !isTeacher(user)) redirect("/");
  return user;
}

/** For everything inside one course. */
export async function requireCourseManager(courseId: number) {
  const user = await getCurrentUser();
  if (!user || !canManageCourse(user, courseId)) redirect("/");
  await outsideExam(user);
  return user;
}

/** For actions that get only an assignment id: the course is looked up, never taken from the client. */
export async function requireAssignmentManager(assignmentId: number) {
  const user = await requireStaff();
  if (isTeacher(user)) return user;
  if (!Number.isInteger(assignmentId)) redirect("/");
  const [row] = await db
    .select({ courseId: assignments.courseId })
    .from(assignments)
    .where(eq(assignments.id, assignmentId))
    .limit(1);
  if (!row || !canManageCourse(user, row.courseId)) redirect("/");
  return user;
}
