import Link from "next/link";

export default function ProblemNotFound() {
  return (
    <div className="flex flex-col items-start gap-3">
      <p>找不到這個題目，可能已被刪除。</p>
      <Link href="/dashboard/problems" className="text-sm font-medium underline underline-offset-4">
        返回題庫
      </Link>
    </div>
  );
}
