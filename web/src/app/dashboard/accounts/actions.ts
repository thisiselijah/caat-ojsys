"use server";

import { refresh } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/errors";
import { identityEnum, users, type Identity } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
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
  const me = await requireStaff();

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
  // A TA must not be able to create a teacher account (privilege escalation).
  if (identity === "teacher" && me.identity !== "teacher") {
    return fail("只有教師可以建立教師帳號");
  }

  try {
    await db.insert(users).values({
      account,
      password: await hashPassword(password),
      identity: identity as Identity,
    });
  } catch (err) {
    if (isUniqueViolation(err)) return fail(`帳號「${account}」已存在`);
    throw err;
  }

  refresh(); // re-render the account list
  return { status: "success", message: `已建立帳號「${account}」` };
}

/** Bound with the target id: `deleteAccount.bind(null, userId)`. */
export async function deleteAccount(
  userId: number,
): Promise<DeleteResult> {
  const me = await requireStaff();

  // Bound arguments come back from the client, so don't trust their type.
  if (!Number.isInteger(userId)) return { error: "參數錯誤" };
  if (userId === me.id) {
    return { error: "不能刪除自己的帳號" };
  }

  const [target] = await db
    .select({ identity: users.identity })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (target) {
    // Same rule as creation: a TA can't remove a teacher.
    if (target.identity === "teacher" && me.identity !== "teacher") {
      return { error: "只有教師可以刪除教師帳號" };
    }
    // course_members rows are removed by ON DELETE CASCADE.
    await db.delete(users).where(eq(users.id, userId));
  }

  refresh();
  return undefined;
}
