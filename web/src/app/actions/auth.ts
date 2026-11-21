"use server";

import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { isStaff } from "@/lib/auth";
import { getDummyHash, verifyPassword } from "@/lib/password";
import { createSession, deleteSession } from "@/lib/session";

export type LoginState = { error: string; account: string } | undefined;

const GENERIC_ERROR = "帳號或密碼錯誤";

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const account = String(formData.get("account") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!account || !password) {
    return { error: "請輸入帳號與密碼", account };
  }
  if (account.length > 64 || password.length > 256) {
    return { error: GENERIC_ERROR, account };
  }

  const [user] = await db
    .select({ id: users.id, password: users.password, identity: users.identity })
    .from(users)
    .where(eq(users.account, account))
    .limit(1);

  // Always run a hash comparison so unknown accounts take as long as wrong passwords.
  const ok = await verifyPassword(password, user?.password ?? (await getDummyHash()));
  if (!user || !ok) {
    return { error: GENERIC_ERROR, account };
  }

  await createSession(user.id);
  // Staff land on the TUI menu (管理後台); students go to their course overview.
  redirect(isStaff(user.identity) ? "/" : "/courses");
}

export async function logout(): Promise<void> {
  await deleteSession();
  redirect("/"); // the homepage shows the login form when logged out
}
