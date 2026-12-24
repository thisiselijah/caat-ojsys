import type { Metadata } from "next";
import { Suspense } from "react";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { passwordResets, users } from "@/db/schema";
import { hashToken } from "@/lib/tokens";
import { passwordMin } from "@/lib/password-rules";
import { CenteredCard } from "@/components/centered-card";
import { completeReset } from "../actions";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = {
  title: "重設密碼 | CAAT OJ",
  robots: { index: false },
  // The token is in the URL. Not "no-referrer": that breaks the Origin check of forms.
  referrer: "same-origin",
};

export default function ResetPage(props: PageProps<"/reset/[token]">) {
  return (
    <CenteredCard>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Reset params={props.params} />
      </Suspense>
    </CenteredCard>
  );
}

// Opening the link changes nothing (mail scanners do); sending the form does.
async function Reset({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [reset] = await db
    .select({ account: users.account, identity: users.identity })
    .from(passwordResets)
    .innerJoin(users, eq(users.id, passwordResets.userId))
    .where(and(eq(passwordResets.tokenHash, hashToken(token)), gt(passwordResets.expiresAt, sql`now()`)))
    .limit(1);

  if (!reset) {
    return (
      <>
        <h1 className="mb-2 text-xl font-semibold">連結無效</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          連結已過期或已使用過。請在首頁選「忘記密碼」，或向教師索取新連結。
        </p>
      </>
    );
  }

  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">重設密碼</h1>
      <p className="mb-6 text-sm text-zinc-500 dark:text-zinc-400">帳號 {reset.account}</p>
      <ResetForm action={completeReset.bind(null, token)} account={reset.account} min={passwordMin(reset.identity)} />
    </>
  );
}
