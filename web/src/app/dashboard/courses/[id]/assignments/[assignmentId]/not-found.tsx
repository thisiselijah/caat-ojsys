import Link from "next/link";

export default function AssignmentNotFound() {
  return (
    <div className="flex flex-col items-start gap-3">
      <p>找不到這份作業或考試，可能已被刪除。</p>
      <Link href="/dashboard/courses" className="text-sm font-medium underline underline-offset-4">
        返回課程列表
      </Link>
    </div>
  );
}
