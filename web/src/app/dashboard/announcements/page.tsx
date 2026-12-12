import Link from "next/link";
import { Suspense } from "react";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { announcements } from "@/db/schema";
import { requireTeacher } from "@/lib/auth";
import { announcementStatus, announcementStatusLabels, type AnnouncementStatus } from "@/lib/announcements";
import { dateTimeFormat } from "@/lib/assignments";
import { DeleteButton } from "@/components/delete-button";
import { createAnnouncement, deleteAnnouncement } from "./actions";
import { AnnouncementForm } from "./announcement-form";

export default function AnnouncementsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <Announcements />
    </Suspense>
  );
}

const statusClass: Record<AnnouncementStatus, string> = {
  showing: "bg-success-soft text-success-strong",
  scheduled: "bg-info-soft text-info-strong",
  ended: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
};
// What people see now, then what is still to come, then the past.
const statusOrder: Record<AnnouncementStatus, number> = { showing: 0, scheduled: 1, ended: 2 };

async function Announcements() {
  await requireTeacher();
  const now = new Date();
  const list = (await db.select().from(announcements).orderBy(desc(announcements.startsAt), desc(announcements.id)))
    .map((a) => ({ ...a, status: announcementStatus(a, now) }))
    .sort((a, b) => statusOrder[a.status] - statusOrder[b.status]);

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        公告會顯示在登入後的首頁選單，以及「總覽」頁的最上面，所有登入的人都看得到。置頂的排在前面，其餘新的在前。
      </p>
      <AnnouncementForm action={createAnnouncement} />

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">
          所有公告 <span className="text-sm font-normal text-zinc-500">（{list.length}）</span>
        </h2>
        {list.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700">
            還沒有公告。
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {list.map((a) => (
              <li key={a.id} data-announcement={a.id} className="flex flex-col gap-1.5 px-5 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${statusClass[a.status]}`}>
                    {announcementStatusLabels[a.status]}
                  </span>
                  {a.pinned && (
                    <span className="rounded border border-zinc-300 px-1.5 py-0.5 text-xs dark:border-zinc-700">置頂</span>
                  )}
                  <h3 className="font-medium">{a.title}</h3>
                </div>
                <p className="text-xs tabular-nums text-zinc-500">
                  {dateTimeFormat.format(a.startsAt)} 起
                  {a.endsAt ? `，到 ${dateTimeFormat.format(a.endsAt)}` : "，一直顯示到刪除"}
                </p>
                {a.body && <p className="line-clamp-2 text-sm whitespace-pre-line text-zinc-600 dark:text-zinc-400">{a.body}</p>}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-sm">
                  <Link href={`/dashboard/announcements/${a.id}`} className="font-medium underline-offset-4 hover:underline">
                    編輯
                  </Link>
                  <DeleteButton action={deleteAnnouncement.bind(null, a.id)} confirmText={`刪除公告「${a.title}」？`} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
