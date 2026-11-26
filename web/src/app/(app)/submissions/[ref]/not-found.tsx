import Link from "next/link";
import { Narrow } from "../../narrow";

export default function SubmissionNotFound() {
  return (
    <Narrow>
      <div className="flex flex-col items-start gap-3">
        <p>找不到這筆提交。</p>
        <Link href="/submissions" className="text-sm font-medium underline underline-offset-4">
          返回我的提交
        </Link>
      </div>
    </Narrow>
  );
}
