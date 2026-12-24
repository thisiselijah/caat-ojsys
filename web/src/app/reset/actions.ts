"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { passwordResets, users } from "@/db/schema";
import { sameAccount } from "@/lib/accounts";
import { appUrl, sendMail } from "@/lib/mail";
import { hashPassword } from "@/lib/password";
import { newPasswordError } from "@/lib/new-password";
import { setPassword } from "@/lib/set-password";
import { getSettings } from "@/lib/settings";
import { normalizeStudentId, studentEmail } from "@/lib/students";
import { generateToken, hashToken } from "@/lib/tokens";

const MAIL_TTL_MINUTES = 60;
const RESEND_COOLDOWN_MINUTES = 5;

/**
 * 忘記密碼 on the homepage. Only for accounts whose owner proved the school
 * mailbox when setting them up: for others a mailbox of that name proves nothing.
 * The answer is the same whether or not the account exists.
 */
export async function requestPasswordReset(studentId: string): Promise<{ ok: boolean; message: string }> {
  const account = typeof studentId === "string" ? normalizeStudentId(studentId) : null;
  if (!account) return { ok: false, message: "學號格式不正確（4–20 個英數字）" };

  const settings = await getSettings();
  const domain = settings.student_email_domain;
  if (!domain || !settings.app_url || !settings.smtp_host) {
    return { ok: false, message: "系統尚未設定寄信，請向教師索取重設連結" };
  }

  const token = generateToken();
  const link = await appUrl(`/reset/${token}`);
  // After the response, so that its timing doesn't tell whether the account exists.
  after(() => mailResetLink(account, domain, token, link).catch((err) => console.error("Failed to send reset email", err)));

  return {
    ok: true,
    message: `若此帳號存在且驗證過學校信箱，重設連結會寄到該信箱（${MAIL_TTL_MINUTES} 分鐘內有效）。其他帳號請向教師索取連結。`,
  };
}

async function mailResetLink(account: string, domain: string, token: string, link: string) {
  const tokenHash = hashToken(token);
  const queued = await db.transaction(async (tx) => {
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(sameAccount(account), eq(users.identity, "student"), eq(users.emailVerified, true)))
      .for("no key update");
    if (!user) return false;
    await tx.delete(passwordResets).where(and(eq(passwordResets.userId, user.id), lt(passwordResets.expiresAt, sql`now()`)));
    const [recent] = await tx
      .select({ at: passwordResets.createdAt })
      .from(passwordResets)
      .where(
        and(
          eq(passwordResets.userId, user.id),
          eq(passwordResets.emailed, true),
          gt(passwordResets.createdAt, sql`now() - make_interval(mins => ${RESEND_COOLDOWN_MINUTES})`),
        ),
      )
      .limit(1);
    if (recent) return false;
    // Earlier links stay valid, or anyone could keep cancelling someone's reset.
    await tx.insert(passwordResets).values({
      tokenHash,
      userId: user.id,
      emailed: true,
      expiresAt: sql`now() + make_interval(mins => ${MAIL_TTL_MINUTES})`,
    });
    return true;
  });
  if (!queued) return;

  try {
    // `account` is letters and digits only: safe in HTML.
    await sendMail({
      to: studentEmail(account, domain),
      subject: "【CAAT OJ】重設密碼",
      text:
        `你好，\n\n有人為學號 ${account} 申請重設 CAAT OJ 的密碼。\n` +
        `請在 ${MAIL_TTL_MINUTES} 分鐘內開啟以下連結設定新密碼：\n\n${link}\n\n` +
        `如果這不是你本人的操作，請忽略這封信，密碼不會改變。`,
      html:
        `<p>你好，</p><p>有人為學號 <b>${account}</b> 申請重設 CAAT OJ 的密碼。` +
        `請在 ${MAIL_TTL_MINUTES} 分鐘內按下方按鈕設定新密碼：</p>` +
        `<p><a href="${link}" style="display:inline-block;padding:8px 16px;background:#18181b;color:#fff;border-radius:6px;text-decoration:none">重設密碼</a></p>` +
        `<p style="color:#71717a;font-size:12px">或複製連結：${link}<br>如果這不是你本人的操作，請忽略這封信，密碼不會改變。</p>`,
    });
  } catch (err) {
    // A mail that never arrived mustn't start the cooldown.
    await db.delete(passwordResets).where(eq(passwordResets.tokenHash, tokenHash));
    throw err;
  }
}

export type CompleteResetState = { status: "error"; message: string } | undefined;

/** Bound with the token of the link: `completeReset.bind(null, token)`. */
export async function completeReset(
  token: string,
  _prev: CompleteResetState,
  formData: FormData,
): Promise<CompleteResetState> {
  const fail = (message: string) => ({ status: "error" as const, message });
  const expired = "連結無效、已過期或已使用過";
  if (typeof token !== "string" || !token) return fail(expired);

  const password = String(formData.get("password") ?? "");
  const valid = and(eq(passwordResets.tokenHash, hashToken(token)), gt(passwordResets.expiresAt, sql`now()`));
  const [reset] = await db
    .select({ userId: passwordResets.userId, account: users.account, identity: users.identity })
    .from(passwordResets)
    .innerJoin(users, eq(users.id, passwordResets.userId))
    .where(valid);
  if (!reset) return fail(expired); // before spending scrypt on it

  const invalid = newPasswordError(password, String(formData.get("confirm") ?? ""), reset);
  if (invalid) return fail(invalid);

  const hash = await hashPassword(password);
  const done = await db.transaction(async (tx) => {
    // User first, like every writer of reset links.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, reset.userId)).for("no key update");
    const claimed = await tx.delete(passwordResets).where(valid).returning({ userId: passwordResets.userId });
    if (claimed.length === 0) return false;
    await setPassword(tx, reset.userId, hash);
    return true;
  });
  if (!done) return fail(expired);

  redirect("/?reset=1");
}
