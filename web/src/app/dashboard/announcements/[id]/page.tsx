import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { announcements } from "@/db/schema";
import { requireTeacher } from "@/lib/auth";
import { toTaipeiInput } from "@/lib/assignments";
import { updateAnnouncement } from "../actions";
import { AnnouncementForm } from "../announcement-form";

export default function EditAnnouncementPage({ params }: PageProps<"/dashboard/announcements/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <EditAnnouncement params={params} />
    </Suspense>
  );
}

async function EditAnnouncement({ params }: { params: Promise<{ id: string }> }) {
  await requireTeacher();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [a] = await db.select().from(announcements).where(eq(announcements.id, id));
  if (!a) notFound();

  return (
    <div className="flex flex-col gap-4">
      <Link href="/dashboard/announcements" className="text-sm text-zinc-500 hover:underline dark:text-zinc-400">
        ← 所有公告
      </Link>
      <AnnouncementForm
        action={updateAnnouncement.bind(null, a.id)}
        values={{
          title: a.title,
          body: a.body,
          startsAt: toTaipeiInput(a.startsAt),
          endsAt: a.endsAt ? toTaipeiInput(a.endsAt) : "",
          pinned: a.pinned,
        }}
      />
    </div>
  );
}
