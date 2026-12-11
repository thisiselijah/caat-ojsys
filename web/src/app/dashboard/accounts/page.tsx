import Link from "next/link";
import { Suspense } from "react";
import { asc, count, eq } from "drizzle-orm";
import { db } from "@/db";
import { courseMembers, courses, submissions, users } from "@/db/schema";
import { requireTeacher } from "@/lib/auth";
import { keptSubmissionCounts } from "@/lib/deletion";
import { PurgeButton } from "@/components/purge-button";
import { deleteAccount } from "./actions";
import { CreateAccountForm } from "./create-account-form";
import { ResetLinkButton } from "./reset-link-button";

export default function AccountsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <Accounts />
    </Suspense>
  );
}

const dateFormat = new Intl.DateTimeFormat("zh-TW", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Taipei",
});

async function Accounts() {
  const me = await requireTeacher();

  const list = await db
    .select({
      id: users.id,
      account: users.account,
      identity: users.identity,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(asc(users.id));
  const assisting = await db
    .select({ userId: courseMembers.userId, course: courses.nameZh })
    .from(courseMembers)
    .innerJoin(courses, eq(courses.id, courseMembers.courseId))
    .where(eq(courseMembers.role, "ta"))
    .orderBy(asc(courses.id));
  const taCourses = Map.groupBy(assisting, (r) => r.userId);
  const kept = await keptSubmissionCounts(submissions.userId);
  const enrolled = new Map(
    (
      await db
        .select({ userId: courseMembers.userId, n: count() })
        .from(courseMembers)
        .groupBy(courseMembers.userId)
    ).map((r) => [r.userId, r.n]),
  );

  return (
    <div className="flex flex-col gap-6">
      <CreateAccountForm />

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">
          所有帳號 <span className="text-sm font-normal text-zinc-500">（{list.length}）</span>
        </h2>
        <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2 font-medium">ID</th>
                <th className="px-4 py-2 font-medium">帳號</th>
                <th className="px-4 py-2 font-medium">身分</th>
                <th className="px-4 py-2 font-medium">建立時間</th>
                <th className="px-4 py-2 font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {list.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2 tabular-nums text-zinc-500">{u.id}</td>
                  <td className="px-4 py-2 font-medium">
                    {u.account}
                    {u.id === me.id && <span className="ml-2 text-xs text-zinc-500">（你）</span>}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {u.identity === "teacher" ? (
                      "教師"
                    ) : taCourses.has(u.id) ? (
                      <>
                        助教
                        <span className="block max-w-56 truncate text-xs text-zinc-500">
                          {taCourses.get(u.id)!.map((c) => c.course).join("、")}
                        </span>
                      </>
                    ) : (
                      "學生"
                    )}
                  </td>
                  <td className="px-4 py-2 tabular-nums whitespace-nowrap text-zinc-500">
                    {dateFormat.format(u.createdAt)}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 whitespace-nowrap">
                      {u.id !== me.id && <ResetLinkButton userId={u.id} />}
                      {u.id !== me.id ? (
                        <PurgeButton
                          action={deleteAccount.bind(null, u.id)}
                          title={`刪除帳號「${u.account}」？`}
                          consequences={[
                            `帳號「${u.account}」：無法再登入`,
                            ...(kept.has(u.id) ? [`${kept.get(u.id)} 筆提交紀錄與它們的成績（所有課程）`] : []),
                            ...(enrolled.has(u.id) ? [`${enrolled.get(u.id)} 門課的修課／助教資料`] : []),
                          ]}
                          confirmName={kept.has(u.id) ? u.account : undefined}
                        />
                      ) : (
                        <Link href="/password" className="font-medium underline-offset-4 hover:underline">
                          修改密碼
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
