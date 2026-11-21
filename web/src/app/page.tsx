import Link from "next/link";
import { Suspense } from "react";
import { logout } from "@/app/actions/auth";
import { getCurrentUser, identityLabels, isStaff } from "@/lib/auth";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">CAAT OJ</h1>
      <p className="text-zinc-600 dark:text-zinc-400">
        Online judge system. Problems, submissions, and judging are coming soon.
      </p>
      <Suspense fallback={<p className="text-sm text-zinc-500">…</p>}>
        <UserStatus />
      </Suspense>
    </main>
  );
}

async function UserStatus() {
  const user = await getCurrentUser();

  if (!user) {
    return (
      <Link href="/login" className="text-sm font-medium underline underline-offset-4">
        登入
      </Link>
    );
  }

  return (
    <div className="flex items-center gap-4 text-sm">
      <span>
        已登入：<strong>{user.account}</strong>（{identityLabels[user.identity]}）
      </span>
      {isStaff(user.identity) && (
        <Link href="/dashboard" className="font-medium underline underline-offset-4">
          管理後台
        </Link>
      )}
      <form action={logout}>
        <button type="submit" className="font-medium underline underline-offset-4">
          登出
        </button>
      </form>
    </div>
  );
}
