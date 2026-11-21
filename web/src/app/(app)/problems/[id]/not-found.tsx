import Link from "next/link";
import { Narrow } from "../../narrow";

export default function ProblemNotFound() {
  return (
    <Narrow>
      <div className="flex flex-col items-start gap-3">
        <p>找不到這個題目，或目前還不能查看。</p>
        <Link href="/problems" className="text-sm font-medium underline underline-offset-4">
          返回題目列表
        </Link>
      </div>
    </Narrow>
  );
}
