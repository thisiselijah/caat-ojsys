"use server";

import { redirect } from "next/navigation";
import { db } from "@/db";
import { users } from "@/db/schema";
import { sameAccount } from "@/lib/accounts";
import { isStaff, taCourseIdsSql } from "@/lib/auth";
import { getDummyHash, verifyPassword } from "@/lib/password";
import { createSession, deleteSession, knownDevice } from "@/lib/session";
import { allowAttempt, clearAttempts, throttleKeys, LOCKED_MESSAGE } from "@/lib/throttle";

export type LoginState = { error: string; account: string } | undefined;

const GENERIC_ERROR = "帳號或密碼錯誤";

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const account = String(formData.get("account") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!account || !password) {
    return { error: "請輸入帳號與密碼", account };
  }
  if (account.length > 64 || password.length > 256 || account.includes("\0")) {
    return { error: GENERIC_ERROR, account };
  }

  const [user] = await db
    .select({
      id: users.id,
      password: users.password,
      identity: users.identity,
      taCourseIds: taCourseIdsSql,
      sessionVersion: users.sessionVersion,
    })
    .from(users)
    .where(sameAccount(account))
    .limit(1);

  // A browser that has signed in as this user counts by itself, so that someone
  // guessing from elsewhere can't lock the owner out of it.
  const device = user ? await knownDevice(user) : null;
  const key = device ? throttleKeys.device(device) : user ? throttleKeys.user(user.id) : throttleKeys.unknown(account);
  // Counted before the password is looked at, so parallel guesses can't slip through.
  if (!(await allowAttempt(key))) return { error: LOCKED_MESSAGE, account };

  // Always run a hash comparison so unknown accounts take as long as wrong passwords.
  const ok = await verifyPassword(password, user?.password ?? (await getDummyHash()));
  if (!user || !ok) {
    return { error: GENERIC_ERROR, account };
  }

  await clearAttempts(key);
  await createSession(user);
  // Staff land on the TUI menu (管理後台); students go to their course overview.
  redirect(isStaff(user) ? "/" : "/courses");
}

export async function logout(): Promise<void> {
  await deleteSession();
  redirect("/"); // the homepage shows the login form when logged out
}

/** Called by the page after 10 minutes without activity (src/components/idle-logout.tsx). */
export async function idleLogout(): Promise<void> {
  await deleteSession();
  redirect("/?idle=1");
}
