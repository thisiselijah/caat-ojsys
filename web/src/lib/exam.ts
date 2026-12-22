import "server-only";
import { BlockList, isIP } from "node:net";
import { redirect } from "next/navigation";
import { cache } from "react";
import { and, asc, eq, exists, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { instant } from "@/lib/assignment-status";
import { clientIp } from "@/lib/client-ip";
import { assignmentProblems, assignments, courseMembers, courses, problems } from "@/db/schema";

// Exam mode. While an exam of one of their courses is open (starts_at <= now <
// ends_at), a student — someone whose role in that course is "student" — is
// locked into it:
//   - the exam's pages, problems and submissions only; anything else sends them back
//     (enforceExamLock, and checks in the submit action and the APIs);
//   - only from the exam's allowed IPs, if it has any (allowedHere);
//   - only the session of their latest login counts (getCurrentUser);
//   - their results stay hidden until the staff release them (resultsHiddenSql).
// Teachers and the course's TAs are never locked.

export type OpenExam = {
  id: number;
  courseId: number;
  courseName: string;
  title: string;
  /** Until the end, by the database's clock (the student's may be off). */
  msLeft: number;
  allowedIps: string;
};

/**
 * Exams going on in the courses where `userId` is a student, soonest end first: now,
 * or at `at` (the moment the submit action got its request).
 */
export const openExamsFor = cache(async (userId: number, at?: string): Promise<OpenExam[]> => {
  return db
    .select({
      id: assignments.id,
      courseId: assignments.courseId,
      courseName: courses.nameZh,
      title: assignments.title,
      msLeft: sql<number>`(extract(epoch from ${assignments.endsAt} - now()) * 1000)::float8`,
      allowedIps: assignments.allowedIps,
    })
    .from(assignments)
    .innerJoin(courses, eq(courses.id, assignments.courseId))
    .innerJoin(
      courseMembers,
      and(eq(courseMembers.courseId, assignments.courseId), eq(courseMembers.userId, userId), eq(courseMembers.role, "student")),
    )
    .where(and(eq(assignments.kind, "exam"), sql`${instant(at)} >= ${assignments.startsAt}`, sql`${instant(at)} < ${assignments.endsAt}`))
    .orderBy(asc(assignments.endsAt), asc(assignments.id));
});

export type ExamLock = {
  exams: OpenExam[];
  /** The problems of those exams → the exams they're in. */
  problems: Map<number, number[]>;
  /** The client's address as Nginx saw it, or null (no proxy in front). */
  ip: string | null;
  /** Where a locked student is sent back to. */
  home: string;
};

/** null: not in an exam right now (or at `at`, see openExamsFor). */
export const examLock = cache(async (userId: number, at?: string): Promise<ExamLock | null> => {
  const exams = await openExamsFor(userId, at);
  if (exams.length === 0) return null;
  const rows = await db
    .select({ problemId: assignmentProblems.problemId, assignmentId: assignmentProblems.assignmentId })
    .from(assignmentProblems)
    .where(inArray(assignmentProblems.assignmentId, exams.map((e) => e.id)));
  const problems = new Map<number, number[]>();
  for (const r of rows) problems.set(r.problemId, [...(problems.get(r.problemId) ?? []), r.assignmentId]);
  return { exams, problems, ip: await clientIp(), home: `/courses/${exams[0].courseId}/assignments/${exams[0].id}` };
});

/**
 * Where a page is. During an exam a student may be at an assignment, a problem or a
 * submission of the exam; `elsewhere` is everything else (course lists, the bank…).
 */
export type ExamPlace = { assignmentId: number | null } | { problemId: number } | "elsewhere";

export function allowedDuringExam(lock: ExamLock, place: ExamPlace): boolean {
  if (place === "elsewhere") return false;
  if ("problemId" in place) return lock.problems.has(place.problemId);
  return place.assignmentId !== null && lock.exams.some((e) => e.id === place.assignmentId);
}

/** For pages: a locked student who isn't where they may be goes back to the exam. Returns the lock. */
export async function enforceExamLock(userId: number, place: ExamPlace): Promise<ExamLock | null> {
  const lock = await examLock(userId);
  if (lock && !allowedDuringExam(lock, place)) redirect(lock.home);
  return lock;
}

// ── Before the exam ───────────────────────────────────────────────────────────

/**
 * SQL on `problems`: the problem is in an exam that hasn't started, of a course where
 * `userId` is a student. Kept from them as from any student of that course, even when
 * they are a TA of another course and so see the shared bank otherwise
 * (verification/ExamVisibility.tla). Homework isn't held back: bank problems are often
 * reused, and a TA would lose the ones of their own course until it opens.
 */
export function heldBackSql(userId: number): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(assignmentProblems)
      .innerJoin(assignments, eq(assignments.id, assignmentProblems.assignmentId))
      .innerJoin(
        courseMembers,
        and(eq(courseMembers.courseId, assignments.courseId), eq(courseMembers.userId, userId), eq(courseMembers.role, "student")),
      )
      .where(and(eq(assignmentProblems.problemId, problems.id), eq(assignments.kind, "exam"), sql`now() < ${assignments.startsAt}`)),
  );
}

/** Whether `problemId` is held back from `userId` (heldBackSql). */
export async function problemHeldBack(userId: number, problemId: number): Promise<boolean> {
  const [row] = await db
    .select({ one: sql`1` })
    .from(problems)
    .where(and(eq(problems.id, problemId), heldBackSql(userId)))
    .limit(1);
  return row !== undefined;
}

// ── Allowed IPs ───────────────────────────────────────────────────────────────

/** The rules of an exam: an IP or a CIDR range per line, blank lines and #-comments ignored. */
export function parseIpRules(text: string): { list: BlockList | null; errors: string[] } {
  const list = new BlockList();
  const errors: string[] = [];
  let any = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const [address, bits, extra] = line.split("/");
    const family = isIP(address);
    const prefix = bits === undefined ? (family === 6 ? 128 : 32) : Number(bits);
    const max = family === 6 ? 128 : 32;
    if (!family || extra !== undefined || !Number.isInteger(prefix) || prefix < 0 || prefix > max || (bits !== undefined && !/^\d+$/.test(bits))) {
      errors.push(line);
      continue;
    }
    list.addSubnet(address, prefix, family === 6 ? "ipv6" : "ipv4");
    any = true;
  }
  return { list: any ? list : null, errors };
}

/** May this client take `exam` from where it is? Always, if the exam allows anywhere. */
export function allowedHere(lock: ExamLock, examId: number): boolean {
  const exam = lock.exams.find((e) => e.id === examId);
  if (!exam) return true;
  const { list } = parseIpRules(exam.allowedIps);
  if (!list) return true;
  if (!lock.ip) return false;
  return list.check(lock.ip, isIP(lock.ip) === 6 ? "ipv6" : "ipv4");
}

/** The exams of `lock` this client may take from where it is: whose submissions it may see, too. */
export function examsHere(lock: ExamLock): number[] {
  return lock.exams.filter((e) => allowedHere(lock, e.id)).map((e) => e.id);
}

/** The exams of a problem this client can't take from here (all of them must allow it). */
export function blockedForProblem(lock: ExamLock, problemId: number): boolean {
  return (lock.problems.get(problemId) ?? []).some((id) => !allowedHere(lock, id));
}

/**
 * The network of an address, as a rule for 考場 IP: IPv4 → its /24, IPv6 → its /64.
 * A guess at "this room": the staff can still widen or narrow it.
 */
export function networkOf(ip: string): string | null {
  const family = isIP(ip);
  if (family === 4) return `${ip.split(".").slice(0, 3).join(".")}.0/24`;
  if (family !== 6) return null;
  // Expand "::" to get the first four groups.
  const [head, tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = ip.includes("::") && tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  if (groups.length !== 8 || groups.some((g) => g.includes("."))) return null; // IPv4-mapped and the like
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** The network the current request comes from (see clientIp), for a 「使用我目前的網路」 button. */
export async function currentNetwork(): Promise<{ ip: string; network: string } | null> {
  const ip = await clientIp();
  const network = ip && networkOf(ip);
  return ip && network ? { ip, network } : null;
}
