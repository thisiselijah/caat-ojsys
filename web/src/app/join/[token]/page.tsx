import type { Metadata } from "next";
import { Suspense } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { courses } from "@/db/schema";
import { semesterLabels } from "@/app/dashboard/courses/constants";
import { CenteredCard } from "@/components/centered-card";
import { requestJoin } from "../actions";
import { RequestJoinForm } from "./request-join-form";

export const metadata: Metadata = {
  title: "加入課程 | CAAT OJ",
  robots: { index: false },
};

export default function JoinPage(props: PageProps<"/join/[token]">) {
  return (
    <CenteredCard>
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Join params={props.params} />
      </Suspense>
    </CenteredCard>
  );
}

async function Join({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [course] = await db
    .select({ nameZh: courses.nameZh, nameEn: courses.nameEn, year: courses.year, semester: courses.semester })
    .from(courses)
    .where(eq(courses.joinToken, token))
    .limit(1);

  if (!course) {
    return (
      <>
        <h1 className="mb-2 text-xl font-semibold">邀請連結無效</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          這個連結不存在或已被停用，請向授課教師索取新的邀請連結。
        </p>
      </>
    );
  }

  return (
    <>
      <p className="mb-1 text-sm text-zinc-500 dark:text-zinc-400">加入課程</p>
      <h1 className="text-xl font-semibold">{course.nameZh}</h1>
      <p className="mb-6 text-sm text-zinc-500 dark:text-zinc-400">
        {course.nameEn} · {course.year} 學年度 {semesterLabels[course.semester]}
      </p>
      <RequestJoinForm action={requestJoin.bind(null, token)} />
    </>
  );
}
