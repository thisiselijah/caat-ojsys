import { assignmentGrades, gradesCsv } from "@/lib/grades";
import { loadAssignment } from "../data";

/** The grades table as the offline grader's grades.csv. Teachers and the course's TAs only. */
export async function GET(_req: Request, ctx: RouteContext<"/dashboard/courses/[id]/assignments/[assignmentId]/grades.csv">) {
  const { assignment: a, course } = await loadAssignment(ctx.params);
  const csv = gradesCsv(await assignmentGrades(course.id, a));
  // ASCII fallback for old clients; the real name (with the title) in filename*.
  const name = `grades-${a.id}.csv`;
  const full = encodeURIComponent(`${course.nameZh}-${a.title}-grades.csv`).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"; filename*=UTF-8''${full}`,
      "Cache-Control": "no-store",
    },
  });
}
