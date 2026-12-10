import type { AssignmentKind } from "@/db/schema";
import type { AssignmentStatus } from "@/lib/assignments";
import { kindLabels } from "@/lib/assignments";
import { PurgeButton } from "@/components/purge-button";
import { deleteAssignment, deleteAssignmentAndLeave } from "./actions";

/**
 * Deleting an assignment or an exam: a teacher's takes its submissions too (typed
 * confirmation), a TA's only one nobody has submitted to (the server checks both).
 */
export function AssignmentDelete({
  courseId,
  assignment: a,
  submissions,
  students,
  problems,
  teacher,
  leave = false,
}: {
  courseId: number;
  assignment: { id: number; title: string; kind: AssignmentKind; status: AssignmentStatus };
  /** Students' submissions to it (practice and checks have no assignment). */
  submissions: number;
  /** How many students those are. */
  students: number;
  problems: number;
  teacher: boolean;
  /** On the assignment's own page: go back to the list after. */
  leave?: boolean;
}) {
  const kind = kindLabels[a.kind];
  return (
    <PurgeButton
      action={(leave ? deleteAssignmentAndLeave : deleteAssignment).bind(null, courseId, a.id)}
      label={leave ? `刪除${kind}` : "刪除"}
      title={`刪除${kind}「${a.title}」？`}
      blocked={!teacher && submissions > 0 && `有 ${submissions} 筆提交，只有老師可以刪除`}
      consequences={[
        ...(a.status === "open" ? [`${kind}正在進行中：學生會立刻無法再提交${a.kind === "exam" ? "，也會離開考試模式" : ""}`] : []),
        ...(submissions > 0 ? [`${students} 位學生的 ${submissions} 筆提交紀錄與成績`] : []),
        `${kind}的設定與 ${problems} 題的配分（題目留在題庫）`,
      ]}
      confirmName={submissions > 0 ? a.title : undefined}
    />
  );
}
