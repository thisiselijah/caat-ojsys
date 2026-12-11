"use server";

import { refresh } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { isForeignKeyViolation } from "@/db/errors";
import { courseInvitations, courseMembers, courses, users } from "@/db/schema";
import { isTeacher, requireCourseManager, requireTeacher } from "@/lib/auth";
import { deleteUser, HAS_SUBMISSIONS } from "@/lib/deletion";
import { sameAccount } from "@/lib/accounts";
import type { DeleteResult } from "@/components/delete-button";
import { decodeCsv, parseCsv } from "@/lib/csv";
import { normalizeStudentId } from "@/lib/students";
import { generateToken } from "@/lib/tokens";

type InviteEntry = { account: string; role: "student" | "ta" };

// A TA manages the students of their course. Who is a TA is up to teachers:
// every write here that could add or remove one checks for that.
const TA_BY_TEACHER = "只有教師可以指派或移除助教";

/**
 * Put entries on the course invite list (the only IDs allowed to register
 * through the invite link). Skips people already listed or already members.
 * Throws "COURSE_GONE" if the course was deleted meanwhile.
 */
async function addToInviteList(courseId: number, entries: InviteEntry[]) {
  const ids = entries.map((e) => e.account);
  const members = await db
    .select({ account: users.account })
    .from(courseMembers)
    .innerJoin(users, eq(courseMembers.userId, users.id))
    .where(and(eq(courseMembers.courseId, courseId), inArray(sql`upper(${users.account})`, ids)));
  const memberSet = new Set(members.map((m) => m.account.toUpperCase()));
  const toInvite = entries.filter((e) => !memberSet.has(e.account));

  let added: string[] = [];
  if (toInvite.length) {
    try {
      added = (
        await db
          .insert(courseInvitations)
          .values(toInvite.map((e) => ({ courseId, account: e.account, role: e.role })))
          .onConflictDoNothing() // already on the list: keep the existing entry
          .returning({ account: courseInvitations.account })
      ).map((r) => r.account);
    } catch (err) {
      if (isForeignKeyViolation(err)) throw new Error("COURSE_GONE");
      throw err;
    }
  }
  return { added: added.length, alreadyListed: toInvite.length - added.length, members: memberSet.size };
}

/** Course teachers aren't invited this way: only students and TAs. */
function parseRole(value: string): "student" | "ta" | null {
  const v = value.trim().toLowerCase();
  if (v === "" || v === "student" || v === "學生") return "student";
  if (v === "ta" || v === "助教") return "ta";
  return null;
}

// ── Single entry ───────────────────────────────────────────────────────────

export type InviteOneState =
  | { status: "error"; message: string; account: string; role: string }
  | { status: "success"; message: string }
  | undefined;

/** Bound with the course id: `inviteOne.bind(null, courseId)`. */
export async function inviteOne(
  courseId: number,
  _prev: InviteOneState,
  formData: FormData,
): Promise<InviteOneState> {
  const me = await requireCourseManager(courseId);

  const raw = String(formData.get("account") ?? "");
  const roleRaw = String(formData.get("role") ?? "");
  const fail = (message: string) => ({ status: "error" as const, message, account: raw, role: roleRaw });

  if (!Number.isInteger(courseId)) return fail("參數錯誤");
  const account = normalizeStudentId(raw);
  if (!account) return fail("學號格式不正確（4–20 個英數字）");
  const role = parseRole(roleRaw);
  if (!role || roleRaw === "") return fail("角色不正確");
  if (role === "ta" && !isTeacher(me)) return fail(TA_BY_TEACHER);

  let result;
  try {
    result = await addToInviteList(courseId, [{ account, role }]);
  } catch (err) {
    if (err instanceof Error && err.message === "COURSE_GONE") return fail("課程不存在，可能已被刪除");
    throw err;
  }
  if (result.members) return fail(`「${account}」已是課程成員`);
  if (result.alreadyListed) return fail(`「${account}」已在邀請名單中`);

  refresh();
  return { status: "success", message: `已將「${account}」加入邀請名單` };
}

// ── CSV import ─────────────────────────────────────────────────────────────

export type ImportCsvState = { status: "error" | "success"; message: string } | undefined;

const MAX_CSV_BYTES = 512 * 1024;
const MAX_CSV_ROWS = 2000;
const ID_HEADER = /^(學號|帳號|account|student[ _-]?id|id)$/i;
const ROLE_HEADER = /^(角色|身分|role)$/i;

/**
 * Import a CSV of student IDs (column 1) and optional roles (column 2:
 * 學生/助教/student/ta, blank = 學生). With a header row, columns are found by
 * name instead. All-or-nothing: any bad row rejects the whole file.
 * Bound with the course id: `importInviteCsv.bind(null, courseId)`.
 */
export async function importInviteCsv(
  courseId: number,
  _prev: ImportCsvState,
  formData: FormData,
): Promise<ImportCsvState> {
  const me = await requireCourseManager(courseId);
  const fail = (message: string) => ({ status: "error" as const, message });

  if (!Number.isInteger(courseId)) return fail("參數錯誤");
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("請選擇 CSV 檔案");
  if (file.size > MAX_CSV_BYTES) return fail("檔案太大（上限 512 KB）");
  if (!/\.csv$/i.test(file.name)) return fail("請上傳 .csv 檔案");

  const rows = parseCsv(decodeCsv(new Uint8Array(await file.arrayBuffer())));
  if (rows.length === 0) return fail("檔案是空的");

  // Header row: find columns by name; otherwise column 1 = 學號, column 2 = 角色.
  let idCol = 0;
  let roleCol: number | null = 1;
  let firstDataRow = 0;
  const header = rows[0].map((h) => h.trim());
  if (header.some((h) => ID_HEADER.test(h) || ROLE_HEADER.test(h))) {
    idCol = header.findIndex((h) => ID_HEADER.test(h));
    if (idCol < 0) return fail("標題列中找不到「學號」欄");
    const r = header.findIndex((h) => ROLE_HEADER.test(h));
    roleCol = r < 0 ? null : r;
    firstDataRow = 1;
  }

  const dataRows = rows.slice(firstDataRow);
  if (dataRows.length === 0) return fail("檔案中沒有資料列");
  if (dataRows.length > MAX_CSV_ROWS) return fail(`一次最多匯入 ${MAX_CSV_ROWS} 筆`);

  const entries = new Map<string, InviteEntry>(); // dedupe by student ID, first row wins
  const errors: string[] = [];
  dataRows.forEach((row, i) => {
    const line = i + firstDataRow + 1; // 1-based row number as shown in Excel
    const account = normalizeStudentId(row[idCol] ?? "");
    const role = parseRole(roleCol === null ? "" : (row[roleCol] ?? ""));
    if (!account) errors.push(`第 ${line} 列學號「${(row[idCol] ?? "").trim()}」格式不正確`);
    else if (!role) errors.push(`第 ${line} 列角色「${(row[roleCol!] ?? "").trim()}」不正確（學生／助教）`);
    else if (role === "ta" && !isTeacher(me)) errors.push(`第 ${line} 列是助教，${TA_BY_TEACHER}`);
    else if (!entries.has(account)) entries.set(account, { account, role });
  });
  if (errors.length) {
    const shown = errors.slice(0, 5).join("；");
    return fail(`匯入失敗，未加入任何人。${shown}${errors.length > 5 ? `；另有 ${errors.length - 5} 個錯誤` : ""}`);
  }

  let result;
  try {
    result = await addToInviteList(courseId, [...entries.values()]);
  } catch (err) {
    if (err instanceof Error && err.message === "COURSE_GONE") return fail("課程不存在，可能已被刪除");
    throw err;
  }

  const parts = [`已加入名單 ${result.added} 人`];
  if (result.alreadyListed) parts.push(`${result.alreadyListed} 人原本就在名單中`);
  if (result.members) parts.push(`${result.members} 人已是課程成員`);
  const dupes = dataRows.length - entries.size;
  if (dupes) parts.push(`${dupes} 列學號重複已略過`);

  refresh();
  return { status: "success", message: parts.join("，") };
}

/** Bound with both ids: `removeMember.bind(null, courseId, userId)`. */
export async function removeMember(
  courseId: number,
  userId: number,
): Promise<DeleteResult> {
  const me = await requireCourseManager(courseId);
  if (!Number.isInteger(courseId) || !Number.isInteger(userId)) return { error: "參數錯誤" };

  const teacher = isTeacher(me);
  const removed = await db
    .delete(courseMembers)
    .where(
      and(
        eq(courseMembers.courseId, courseId),
        eq(courseMembers.userId, userId),
        // In the WHERE, so that someone made a TA meanwhile isn't removed either.
        teacher ? undefined : eq(courseMembers.role, "student"),
      ),
    )
    .returning({ userId: courseMembers.userId });
  if (!teacher && removed.length === 0) return { error: `找不到這位學生（${TA_BY_TEACHER}）` };

  refresh();
  return undefined;
}

/**
 * Bound: `deleteStudent.bind(null, courseId, userId)`: the account itself, not only
 * the membership. Only a student of this course. A teacher's takes every submission
 * with it; a TA's only an account that has none and is in none of the courses they
 * don't assist (it would be gone from those too).
 */
export async function deleteStudent(courseId: number, userId: number): Promise<DeleteResult> {
  const me = await requireCourseManager(courseId);
  if (!Number.isInteger(courseId) || !Number.isInteger(userId)) return { error: "參數錯誤" };
  const teacher = isTeacher(me);

  try {
    const refused = await db.transaction(async (tx): Promise<string | null> => {
      // The account first, FOR UPDATE: joining a course meanwhile (its foreign key) waits
      // for this, so the memberships read below are all there are.
      const [target] = await tx.select({ identity: users.identity }).from(users).where(eq(users.id, userId)).for("update");
      const memberships = await tx
        .select({ courseId: courseMembers.courseId, role: courseMembers.role })
        .from(courseMembers)
        .where(eq(courseMembers.userId, userId));
      const here = memberships.find((m) => m.courseId === courseId);
      if (!target || !here) return "找不到這位學生，可能已被移除";
      if (here.role !== "student" || target.identity !== "student") return "只能在這裡刪除學生的帳號";
      if (!teacher && memberships.some((m) => !me.taCourseIds.includes(m.courseId))) {
        return "這位學生也在你沒有擔任助教的課程，只有老師可以刪除";
      }
      return deleteUser(tx, userId, teacher);
    });
    if (refused) return { error: refused };
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: `此帳號${HAS_SUBMISSIONS}` };
    throw err;
  }

  refresh();
  return undefined;
}

// ── Invite link & pending invitations ─────────────────────────────────────

/** Create (or replace) the course invite link. The previous link stops working. */
export async function generateJoinLink(courseId: number): Promise<DeleteResult> {
  await requireCourseManager(courseId);
  if (!Number.isInteger(courseId)) return { error: "參數錯誤" };

  await db.update(courses).set({ joinToken: generateToken() }).where(eq(courses.id, courseId));
  refresh();
  return undefined;
}

/** Disable the invite link. Emails already sent stay valid until they expire. */
export async function disableJoinLink(courseId: number): Promise<DeleteResult> {
  await requireCourseManager(courseId);
  if (!Number.isInteger(courseId)) return { error: "參數錯誤" };

  await db.update(courses).set({ joinToken: null }).where(eq(courses.id, courseId));
  refresh();
  return undefined;
}

/** Remove a student ID from the invite list; any emailed link stops working. */
export async function cancelInvitation(courseId: number, account: string): Promise<DeleteResult> {
  const me = await requireCourseManager(courseId);
  if (!Number.isInteger(courseId) || typeof account !== "string") return { error: "參數錯誤" };

  const teacher = isTeacher(me);
  const removed = await db
    .delete(courseInvitations)
    .where(
      and(
        eq(courseInvitations.courseId, courseId),
        eq(courseInvitations.account, account),
        teacher ? undefined : eq(courseInvitations.role, "student"),
      ),
    )
    .returning({ account: courseInvitations.account });
  if (!teacher && removed.length === 0) return { error: `找不到這筆學生邀請（${TA_BY_TEACHER}）` };
  refresh();
  return undefined;
}

// ── Who is a TA: teachers only ─────────────────────────────────────────────

export type AssignTaState =
  | { status: "error"; message: string; account: string }
  | { status: "success"; message: string }
  | undefined;

/**
 * Makes an existing account a TA of the course, without the mailbox round trip:
 * for TAs without a student ID. Bound with the course id.
 */
export async function assignTa(courseId: number, _prev: AssignTaState, formData: FormData): Promise<AssignTaState> {
  await requireTeacher();

  const account = String(formData.get("account") ?? "").trim();
  const fail = (message: string) => ({ status: "error" as const, message, account });
  if (!Number.isInteger(courseId)) return fail("參數錯誤");
  if (!account || account.length > 64 || account.includes("\0")) return fail("請輸入帳號");

  let error: string | null;
  try {
    error = await db.transaction(async (tx) => {
      // Invitation first, then user: the order of completeJoin.
      await tx
        .select({ account: courseInvitations.account })
        .from(courseInvitations)
        .where(and(eq(courseInvitations.courseId, courseId), eq(courseInvitations.account, account.toUpperCase())))
        .for("update");
      // Locked, as completeJoin decides by whether the account is a TA somewhere.
      const [user] = await tx
        .select({ id: users.id, account: users.account, identity: users.identity })
        .from(users)
        .where(sameAccount(account))
        .for("no key update");
      if (!user) return "沒有這個帳號。還沒註冊的人請用邀請名單，角色選「助教」";
      if (user.identity === "teacher") return "教師本來就能管理所有課程，不必指派";
      await tx
        .insert(courseMembers)
        .values({ courseId, userId: user.id, role: "ta" })
        .onConflictDoUpdate({ target: [courseMembers.courseId, courseMembers.userId], set: { role: "ta" } });
      await tx
        .delete(courseInvitations)
        .where(and(eq(courseInvitations.courseId, courseId), eq(courseInvitations.account, user.account.toUpperCase())));
      return null;
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) return fail("課程不存在，可能已被刪除");
    throw err;
  }
  if (error) return fail(error);

  refresh();
  return { status: "success", message: `已將「${account}」設為助教` };
}

/** Bound: `setMemberRole.bind(null, courseId, userId, role)`. */
export async function setMemberRole(courseId: number, userId: number, role: "student" | "ta"): Promise<DeleteResult> {
  await requireTeacher();
  if (!Number.isInteger(courseId) || !Number.isInteger(userId) || (role !== "student" && role !== "ta")) {
    return { error: "參數錯誤" };
  }

  const error = await db.transaction(async (tx) => {
    const [user] = await tx
      .select({ identity: users.identity })
      .from(users)
      .where(eq(users.id, userId))
      .for("no key update");
    if (role === "ta" && user?.identity === "teacher") return "教師本來就能管理所有課程，不必指派";
    const changed = await tx
      .update(courseMembers)
      .set({ role })
      .where(and(eq(courseMembers.courseId, courseId), eq(courseMembers.userId, userId)))
      .returning({ userId: courseMembers.userId });
    return changed.length ? null : "找不到這位成員";
  });
  if (error) return { error };

  refresh();
  return undefined;
}
