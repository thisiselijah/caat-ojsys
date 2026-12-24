import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { passwordMin } from "@/lib/password-rules";
import { CenteredCard } from "@/components/centered-card";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: "修改密碼 | CAAT OJ" };

export default function PasswordPage() {
  return (
    <CenteredCard>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Password />
      </Suspense>
    </CenteredCard>
  );
}

async function Password() {
  const user = await getCurrentUser();
  if (!user) redirect("/");

  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">修改密碼</h1>
      <p className="mb-6 text-sm text-zinc-500 dark:text-zinc-400">帳號 {user.account}</p>
      <ChangePasswordForm account={user.account} min={passwordMin(user.identity)} />
      <Link
        href={isStaff(user) ? "/" : "/courses"}
        className="mt-6 inline-block text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        ← 返回
      </Link>
    </>
  );
}
