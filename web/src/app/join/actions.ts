"use server";

import { redirect } from "next/navigation";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/errors";
import { courseInvitations, courseMembers, courses, users } from "@/db/schema";
import { sameAccount } from "@/lib/accounts";
import { claimsAccount } from "@/lib/join";
import { appUrl, sendMail } from "@/lib/mail";
import { hashPassword } from "@/lib/password";
import { newPasswordError } from "@/lib/new-password";
import { createSession } from "@/lib/session";
import { setPassword } from "@/lib/set-password";
import { getSettings } from "@/lib/settings";
import { normalizeStudentId, studentEmail } from "@/lib/students";
import { generateToken, hashToken } from "@/lib/tokens";

const INVITE_TTL_HOURS = 24;
const RESEND_COOLDOWN_SECONDS = 60;

// ── Step 1: student enters their ID on /join/<joinToken> ───────────────────

export type RequestJoinState =
  | { status: "error"; message: string; account: string }
  | { status: "success"; message: string }
  | undefined;

/** Bound with the course's join token: `requestJoin.bind(null, joinToken)`. */
export async function requestJoin(
  joinToken: string,
  _prev: RequestJoinState,
  formData: FormData,
): Promise<RequestJoinState> {
  const raw = String(formData.get("account") ?? "");
  const fail = (message: string) => ({ status: "error" as const, message, account: raw });

  if (typeof joinToken !== "string" || !joinToken) return fail("邀請連結無效");
  const [course] = await db
    .select({ id: courses.id, nameZh: courses.nameZh })
    .from(courses)
    .where(eq(courses.joinToken, joinToken))
    .limit(1);
  if (!course) return fail("邀請連結無效或已停用，請向授課教師索取新連結");

  const account = normalizeStudentId(raw);
  if (!account) return fail("學號格式不正確（4–20 個英數字）");

  // Only student IDs that staff put on this course's invite list may register.
  const thisInvite = and(eq(courseInvitations.courseId, course.id), eq(courseInvitations.account, account));
  const [invite] = await db
    .select({ emailSentAt: courseInvitations.emailSentAt })
    .from(courseInvitations)
    .where(thisInvite)
    .limit(1);
  if (!invite) {
    return fail("此學號不在本課程的邀請名單中，請聯絡授課教師。若你已加入課程，請直接登入。");
  }

  const email = studentEmail(account, (await getSettings()).student_email_domain);
  const sent = {
    status: "success" as const,
    message: `驗證信已寄到 ${email}，請在 ${INVITE_TTL_HOURS} 小時內點選信中的連結。`,
  };

  // Rate limit: at most one email per student per course per minute.
  if (invite.emailSentAt && Date.now() - invite.emailSentAt.getTime() < RESEND_COOLDOWN_SECONDS * 1000) {
    return sent;
  }

  // A new request replaces the previous token (the old email link stops working).
  const token = generateToken();
  await db
    .update(courseInvitations)
    .set({
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + INVITE_TTL_HOURS * 3600 * 1000),
      emailSentAt: new Date(),
    })
    .where(thisInvite);

  const link = await appUrl(`/join/verify/${token}`);
  try {
    await sendMail({
      to: email,
      subject: `【CAAT OJ】加入課程「${course.nameZh}」的驗證信`,
      text:
        `你好，\n\n有人以學號 ${account} 申請加入 CAAT OJ 課程「${course.nameZh}」。\n` +
        `請在 ${INVITE_TTL_HOURS} 小時內開啟以下連結完成驗證：\n\n${link}\n\n` +
        `如果這不是你本人的操作，請忽略這封信。`,
      html:
        `<p>你好，</p><p>有人以學號 <b>${account}</b> 申請加入 CAAT OJ 課程「${escapeHtml(course.nameZh)}」。` +
        `請在 ${INVITE_TTL_HOURS} 小時內按下方按鈕完成驗證：</p>` +
        `<p><a href="${link}" style="display:inline-block;padding:8px 16px;background:#18181b;color:#fff;border-radius:6px;text-decoration:none">完成驗證</a></p>` +
        `<p style="color:#71717a;font-size:12px">或複製連結：${link}<br>如果這不是你本人的操作，請忽略這封信。</p>`,
    });
  } catch (err) {
    console.error("Failed to send join email", err);
    // Keep the student on the list; just forget the token that never arrived.
    await db
      .update(courseInvitations)
      .set({ tokenHash: null, expiresAt: null, emailSentAt: null })
      .where(thisInvite);
    return fail("驗證信寄送失敗，請稍後再試");
  }

  return sent;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ── Step 2: student opens the emailed link /join/verify/<token> ────────────

export type CompleteJoinState = { status: "error"; message: string } | undefined;

/**
 * Bound with the emailed token: `completeJoin.bind(null, token)`.
 * - no account yet: registers it;
 * - an account someone made for the student: they set its password (claimsAccount);
 * - otherwise: only joins.
 */
export async function completeJoin(
  token: string,
  _prev: CompleteJoinState,
  formData: FormData,
): Promise<CompleteJoinState> {
  const fail = (message: string) => ({ status: "error" as const, message });
  if (typeof token !== "string" || !token) return fail("驗證連結無效");

  const valid = and(eq(courseInvitations.tokenHash, hashToken(token)), gt(courseInvitations.expiresAt, sql`now()`));
  const expired = "驗證連結無效或已過期，請重新從課程邀請連結申請";
  const [invite] = await db.select({ account: courseInvitations.account }).from(courseInvitations).where(valid).limit(1);
  if (!invite) return fail(expired);

  const userColumns = { id: users.id, account: users.account, identity: users.identity, emailVerified: users.emailVerified };
  const [existing] = await db.select(userColumns).from(users).where(sameAccount(invite.account)).limit(1);

  // A new or claimed account: validate the password before touching the DB.
  let passwordHash: string | undefined;
  if (!existing || (await claimsAccount(db, existing))) {
    const password = String(formData.get("password") ?? "");
    // Teachers never get here (claimsAccount).
    const invalid = newPasswordError(password, String(formData.get("confirm") ?? ""), {
      account: existing?.account ?? invite.account,
      identity: "student",
    });
    if (invalid) return fail(invalid);
    passwordHash = await hashPassword(password);
  }

  let result: { error: string } | { session: { id: number; sessionVersion: number } | null; asTa: boolean };
  try {
    result = await db.transaction(async (tx) => {
      // Locked, then used up: a link works once, and cancelling it first wins.
      const [claimed] = await tx
        .select({ courseId: courseInvitations.courseId, account: courseInvitations.account, role: courseInvitations.role })
        .from(courseInvitations)
        .where(valid)
        .for("update");
      if (!claimed) return { error: expired };

      const [user] = await tx.select(userColumns).from(users).where(sameAccount(claimed.account)).for("no key update");
      // Decided again under the lock: it may have changed since the form was shown.
      const needsPassword = !user || (await claimsAccount(tx, user));
      if (needsPassword && !passwordHash) return { error: "帳號狀態剛變更，請重新整理頁面後再試一次" };

      let session: { id: number; sessionVersion: number } | null = null;
      if (!user) {
        [session] = await tx
          .insert(users)
          .values({ account: claimed.account, password: passwordHash!, identity: "student", emailVerified: true })
          .returning({ id: users.id, sessionVersion: users.sessionVersion });
      } else if (needsPassword) {
        session = await setPassword(tx, user.id, passwordHash!);
        await tx.update(users).set({ emailVerified: true }).where(eq(users.id, user.id));
      }

      await tx
        .insert(courseMembers)
        .values({ courseId: claimed.courseId, userId: user?.id ?? session!.id, role: claimed.role })
        .onConflictDoNothing(); // already a member: nothing to do
      await tx
        .delete(courseInvitations)
        .where(and(eq(courseInvitations.courseId, claimed.courseId), eq(courseInvitations.account, claimed.account)));
      return { session, asTa: claimed.role === "ta" };
    });
  } catch (err) {
    // Someone registered this account between the check and the insert.
    if (isUniqueViolation(err)) return fail("此學號剛完成註冊，請重新整理頁面後再試一次");
    throw err;
  }
  if ("error" in result) return fail(result.error);

  if (result.session) {
    await createSession(result.session); // just proved the mailbox and set a password
    redirect(result.asTa ? "/" : "/courses");
  }
  // Existing accounts still log in with their own password.
  redirect("/?joined=1");
}
