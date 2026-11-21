import { Suspense } from "react";
import { ComingSoon } from "../coming-soon";

export default function ProblemsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
      <ComingSoon title="題目管理" description="尚未建立題目資料表，之後會在這裡新增、編輯題目與測資。" />
    </Suspense>
  );
}
