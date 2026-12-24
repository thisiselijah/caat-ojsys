import type { Metadata } from "next";
import { Suspense } from "react";
import { and, eq, gt, sql } from "drizzle-orm";
import { CenteredCard } from "@/components/centered-card";
import { db } from "@/db";
import { courseInvitations, courseMembers, courses, users } from "@/db/schema";
import { sameAccount } from "@/lib/accounts";
import { claimsAccount } from "@/lib/join";
import { hashToken } from "@/lib/tokens";
import { completeJoin } from "../../actions";
import { CompleteJoinForm } from "./complete-join-form";

export const metadata: Metadata = {
  title: "完成驗證 | CAAT OJ",
  robots: { index: false },
};

export default function VerifyPage(props: PageProps<"/join/verify/[token]">) {
  return (
    <CenteredCard>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Verify params={props.params} />
      </Suspense>
    </CenteredCard>
  );
}

// Opening this page changes nothing. Mail scanners often prefetch links, so
// the account is only created / joined when the student submits the form.
async function Verify({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  const [invite] = await db
    .select({ account: courseInvitations.account, courseId: courses.id, courseName: courses.nameZh })
    .from(courseInvitations)
    .innerJoin(courses, eq(courseInvitations.courseId, courses.id))
    .where(and(eq(courseInvitations.tokenHash, hashToken(token)), gt(courseInvitations.expiresAt, sql`now()`)))
    .limit(1);

  if (!invite) {
    return (
      <>
        <h1 className="mb-2 text-xl font-semibold">驗證連結無效</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          連結已過期、已使用過，或已被新的申請取代。請重新從課程邀請連結申請。
        </p>
      </>
    );
  }

  const [user] = await db
    .select({ id: users.id, identity: users.identity, emailVerified: users.emailVerified })
    .from(users)
    .where(sameAccount(invite.account))
    .limit(1);

  const [alreadyMember] = user
    ? await db
        .select({ userId: courseMembers.userId })
        .from(courseMembers)
        .where(and(eq(courseMembers.courseId, invite.courseId), eq(courseMembers.userId, user.id)))
        .limit(1)
    : [];

  const mode = !user
    ? "register"
    : (await claimsAccount(db, user))
      ? "claim"
      : alreadyMember
        ? "already-member"
        : "join";

  return (
    <>
      <p className="mb-1 text-sm text-zinc-500 dark:text-zinc-400">加入課程</p>
      <h1 className="mb-1 text-xl font-semibold">{invite.courseName}</h1>
      <p className="mb-6 text-sm text-zinc-500 dark:text-zinc-400">學號 {invite.account}</p>
      <CompleteJoinForm
        action={completeJoin.bind(null, token)}
        mode={mode}
      />
    </>
  );
}
