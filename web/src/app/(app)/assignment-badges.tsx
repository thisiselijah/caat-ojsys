import type { AssignmentKind } from "@/db/schema";
import { kindLabels, statusLabels, type AssignmentStatus } from "@/lib/assignments";

export function KindBadge({ kind }: { kind: AssignmentKind }) {
  return (
    <span
      className={
        "rounded-full px-2 py-0.5 text-xs font-medium " +
        (kind === "exam"
          ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
          : "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300")
      }
    >
      {kindLabels[kind]}
    </span>
  );
}

export function StatusBadge({ status }: { status: AssignmentStatus }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs ${statusLabels[status].className}`}>
      {statusLabels[status].label}
    </span>
  );
}
