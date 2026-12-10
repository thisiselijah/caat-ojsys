"use server";

import { refresh } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { isForeignKeyViolation, isUniqueViolation } from "@/db/errors";
import { identityEnum, passwordResets, submissions, users, type Identity } from "@/db/schema";
import { requireTeacher } from "@/lib/auth";
import { deleteDisposableSubmissions, HAS_SUBMISSIONS } from "@/lib/deletion";
import { appUrl } from "@/lib/mail";
import { normalizeStudentId } from "@/lib/students";
import { generateToken, hashToken } from "@/lib/tokens";
import { hashPassword } from "@/lib/password";
import type { DeleteResult } from "@/components/delete-button";

export type CreateAccountState =
  | { status: "error"; message: string; account: string; identity: string }
  | { status: "success"; message: string }
  | undefined;

const ACCOUNT_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

export async function createAccount(
  _prev: CreateAccountState,
  formData: FormData,
): Promise<CreateAccountState> {
  await requireTeacher();

  const account = String(formData.get("account") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const identity = String(formData.get("identity") ?? "");
  const fail = (message: string) => ({ status: "error" as const, message, account, identity });

  if (!ACCOUNT_PATTERN.test(account)) {
    return fail("帳號只能包含英數字與 _ . -，長度 1–64");
  }
  if (password.length < 8 || password.length > 256) {
    return fail("密碼長度需為 8–256 字元");
  }
  if (!(identityEnum.enumValues as readonly string[]).includes(identity)) {
    return fail("身分不正確");
  }

  // Stored like the accounts students register themselves.
  const stored = (identity === "student" && normalizeStudentId(account)) || account;
  try {
    await db.insert(users).values({
      account: stored,
      password: await hashPassword(password),
      identity: identity as Identity,
    });
  } catch (err) {
    if (isUniqueViolation(err)) return fail(`帳號「${account}」已存在`);
    throw err;
  }

  refresh(); // re-render the account list
  return { status: "success", message: `已建立帳號「${stored}」` };
}

/** Bound with the target id: `deleteAccount.bind(null, userId)`. */
export async function deleteAccount(
  userId: number,
): Promise<DeleteResult> {
  const me = await requireTeacher();

  // Bound arguments come back from the client, so don't trust their type.
  if (!Number.isInteger(userId)) return { error: "參數錯誤" };
  if (userId === me.id) {
    return { error: "不能刪除自己的帳號" };
  }

  try {
    await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
      await deleteDisposableSubmissions(tx, submissions.userId, userId);
      // course_members rows are removed by ON DELETE CASCADE.
      await tx.delete(users).where(eq(users.id, userId));
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: `此帳號${HAS_SUBMISSIONS}` };
    throw err;
  }

  refresh();
  return undefined;
}

// ── Password reset by a teacher ─────────────────────────────────────────────

const LINK_TTL_HOURS = 24;

export type ResetLinkState =
  | { status: "error"; message: string }
  | { status: "success"; url: string; hours: number }
  | undefined;

/**
 * A one-time link to hand to the user, for who can't use 忘記密碼 (staff, or no mail).
 * Teachers only: whoever holds the link can sign in as that user.
 */
export async function createResetLink(userId: number): Promise<ResetLinkState> {
  const me = await requireTeacher();
  const fail = (message: string) => ({ status: "error" as const, message });
  if (!Number.isInteger(userId)) return fail("參數錯誤");
  if (userId === me.id) return fail("自己的密碼請用「修改密碼」");

  const token = generateToken();
  let url: string;
  try {
    url = await appUrl(`/reset/${token}`);
  } catch {
    return fail("請先在系統設定填入網站網址");
  }

  const made = await db.transaction(async (tx) => {
    const [target] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
    if (!target) return false;
    // One such link per user: the previous one stops working.
    await tx.delete(passwordResets).where(and(eq(passwordResets.userId, userId), eq(passwordResets.emailed, false)));
    await tx.insert(passwordResets).values({
      tokenHash: hashToken(token),
      userId,
      emailed: false,
      expiresAt: sql`now() + make_interval(hours => ${LINK_TTL_HOURS})`,
    });
    return true;
  });
  return made ? { status: "success", url, hours: LINK_TTL_HOURS } : fail("帳號不存在，可能已被刪除");
}
