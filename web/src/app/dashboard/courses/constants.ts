import type { CourseRole } from "@/db/schema";

// `year` is the ROC academic year (學年度), e.g. 115.
export const MIN_YEAR = 100;
export const MAX_YEAR = 200;

export const semesterLabels: Record<number, string> = { 1: "上學期", 2: "下學期" };

export const roleLabels: Record<CourseRole, string> = {
  teacher: "授課教師",
  ta: "助教",
  student: "學生",
};

/** Sort members teacher → TA → student, then by account. */
const roleOrder: CourseRole[] = ["teacher", "ta", "student"];
export function compareMembers(
  a: { role: CourseRole; account: string },
  b: { role: CourseRole; account: string },
): number {
  return roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role) || a.account.localeCompare(b.account);
}

export const dateFormat = new Intl.DateTimeFormat("zh-TW", {
  dateStyle: "medium",
  timeZone: "Asia/Taipei",
});
