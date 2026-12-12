import Link from "next/link";

export default function AnnouncementNotFound() {
  return (
    <div className="flex flex-col items-start gap-3">
      <p>找不到這則公告，可能已被刪除。</p>
      <Link href="/dashboard/announcements" className="text-sm font-medium underline underline-offset-4">
        返回公告列表
      </Link>
    </div>
  );
}
