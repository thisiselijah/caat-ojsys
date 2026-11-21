import { Suspense } from "react";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { identityLabels, requireStaff } from "@/lib/auth";
import { DeleteButton } from "@/components/delete-button";
import { deleteAccount } from "./actions";
import { CreateAccountForm } from "./create-account-form";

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

type AccountRef = { id: number; identity: string };

/** Mirrors the checks in deleteAccount (the server re-checks anyway). */
function canDelete(me: AccountRef, target: AccountRef): boolean {
  if (me.id === target.id) return false;
  if (target.identity === "teacher" && me.identity !== "teacher") return false;
  return true;
}

async function Accounts() {
  const me = await requireStaff();

  const list = await db
    .select({
      id: users.id,
      account: users.account,
      identity: users.identity,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(asc(users.id));

  return (
    <div className="flex flex-col gap-6">
      <CreateAccountForm canCreateTeacher={me.identity === "teacher"} />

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
                  <td className="px-4 py-2">{identityLabels[u.identity]}</td>
                  <td className="px-4 py-2 tabular-nums text-zinc-500">
                    {dateFormat.format(u.createdAt)}
                  </td>
                  <td className="px-4 py-2">
                    {canDelete(me, u) ? (
                      <DeleteButton
                        action={deleteAccount.bind(null, u.id)}
                        confirmText={`刪除「${u.account}」？`}
                      />
                    ) : (
                      <span className="text-zinc-400">—</span>
                    )}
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
