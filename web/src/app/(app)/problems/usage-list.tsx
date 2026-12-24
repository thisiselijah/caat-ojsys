import { Badge } from "@/components/badge";
import { kindLabels } from "@/lib/assignments";
import type { ProblemUsage } from "@/lib/problems";

/** "計算機演算法 · HW1" chips for where a problem is used. */
export function UsageList({ usages }: { usages: ProblemUsage[] }) {
  if (usages.length === 0) return <span className="text-zinc-400">—</span>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {usages.map((u) => (
        <li key={u.assignmentId}>
          <Badge className="inline-block">
            {u.courseName} · {kindLabels[u.kind]}「{u.assignmentTitle}」
          </Badge>
        </li>
      ))}
    </ul>
  );
}
