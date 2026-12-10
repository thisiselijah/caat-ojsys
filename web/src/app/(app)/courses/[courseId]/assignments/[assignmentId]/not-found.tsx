import Link from "next/link";
import { Narrow } from "../../../../narrow";

export default function AssignmentNotFound() {
  return (
    <Narrow>
      <div className="flex flex-col items-start gap-3">
        <p>找不到這份作業或考試。</p>
        <Link href="/courses" className="text-sm font-medium underline underline-offset-4">
          返回總覽
        </Link>
      </div>
    </Narrow>
  );
}
