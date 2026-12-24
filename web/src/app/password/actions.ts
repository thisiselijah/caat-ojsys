"use server";

import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { hashPassword, verifyPassword } from "@/lib/password";
import { newPasswordError } from "@/lib/new-password";
import { createSession } from "@/lib/session";
import { setPassword } from "@/lib/set-password";
import { allowAttempt, LOCKED_MESSAGE, throttleKeys } from "@/lib/throttle";

export type ChangePasswordState = { status: "error" | "success"; message: string } | undefined;

export async function changePassword(_prev: ChangePasswordState, formData: FormData): Promise<ChangePasswordState> {
  const me = await getCurrentUser();
  if (!me) redirect("/");

  const current = String(formData.get("current") ?? "");
  const password = String(formData.get("password") ?? "");
  const fail = (message: string) => ({ status: "error" as const, message });

  const invalid = newPasswordError(password, String(formData.get("confirm") ?? ""), me);
  if (invalid) return fail(invalid);
  if (!current || current.length > 256) return fail("目前的密碼錯誤");
  // Or a borrowed session could be used to guess the password.
  if (!(await allowAttempt(throttleKeys.change(me.id)))) return fail(LOCKED_MESSAGE);

  const [stored] = await db.select({ password: users.password }).from(users).where(eq(users.id, me.id));
  if (!stored || !(await verifyPassword(current, stored.password))) return fail("目前的密碼錯誤");

  const hash = await hashPassword(password);
  const user = await db.transaction(async (tx) => {
    const [row] = await tx.select({ password: users.password }).from(users).where(eq(users.id, me.id)).for("no key update");
    // Changed or reset meanwhile: what was verified is no longer the password.
    if (row?.password !== stored.password) return null;
    return setPassword(tx, me.id, hash);
  });
  if (!user) return fail("密碼剛被變更，請重新登入");

  await createSession(user); // this browser stays signed in
  return { status: "success", message: "已修改密碼，其他裝置都已登出" };
}
