import type { ProblemUsage } from "@/lib/problems";

const kindLabels = { homework: "作業", exam: "考試" } as const;

/** "計算機演算法 · HW1" chips for where a problem is used. */
export function UsageList({ usages }: { usages: ProblemUsage[] }) {
  if (usages.length === 0) return <span className="text-zinc-400">—</span>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {usages.map((u) => (
        <li
          key={u.assignmentId}
          className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
        >
          {u.courseName} · {kindLabels[u.kind]}「{u.assignmentTitle}」
        </li>
      ))}
    </ul>
  );
}
