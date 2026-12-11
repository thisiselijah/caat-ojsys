import type { AssignmentKind } from "@/db/schema";
import { kindLabels, statusLabels, type AssignmentStatus } from "@/lib/assignments";

export function KindBadge({ kind }: { kind: AssignmentKind }) {
  return (
    <span
      className={
        "rounded-full px-2 py-0.5 text-xs font-medium " +
        (kind === "exam"
          ? "bg-warning-soft text-warning-strong"
          : "bg-info-soft text-info-strong")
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
