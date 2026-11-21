import type { Metadata } from "next";
import { Suspense } from "react";
import { JoinedNotice } from "./joined-notice";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "登入 | CAAT OJ",
};

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 p-8 shadow-sm dark:border-zinc-800">
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">登入</h1>
        <p className="mb-6 text-sm text-zinc-500 dark:text-zinc-400">CAAT OJ</p>
        {/* Reads the query string, so it can't be part of the static shell. */}
        <Suspense fallback={null}>
          <JoinedNotice />
        </Suspense>
        <LoginForm />
      </div>
    </main>
  );
}
