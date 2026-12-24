import { Badge } from "@/components/badge";
import type { AssignmentKind } from "@/db/schema";
import { kindLabels, statusLabels, type AssignmentStatus } from "@/lib/assignments";

export function KindBadge({ kind }: { kind: AssignmentKind }) {
  return <Badge tone={kind === "exam" ? "warning" : "info"}>{kindLabels[kind]}</Badge>;
}

export function StatusBadge({ status }: { status: AssignmentStatus }) {
  return <Badge tone={statusLabels[status].tone}>{statusLabels[status].label}</Badge>;
}
