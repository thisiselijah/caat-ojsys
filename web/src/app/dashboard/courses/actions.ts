"use server";

import { refresh } from "next/cache";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { isForeignKeyViolation } from "@/db/errors";
import { assignments, courses, submissions } from "@/db/schema";
import { requireTeacher } from "@/lib/auth";
import { HAS_SUBMISSIONS } from "@/lib/deletion";
import type { DeleteResult } from "@/components/delete-button";
import { MAX_YEAR, MIN_YEAR } from "./constants";

export type CreateCourseState =
  | {
      status: "error";
      message: string;
      nameZh: string;
      nameEn: string;
      year: string;
      semester: string;
    }
  | { status: "success"; message: string }
  | undefined;

export async function createCourse(
  _prev: CreateCourseState,
  formData: FormData,
): Promise<CreateCourseState> {
  await requireTeacher();

  const nameZh = String(formData.get("nameZh") ?? "").trim();
  const nameEn = String(formData.get("nameEn") ?? "").trim();
  const year = String(formData.get("year") ?? "").trim();
  const semester = String(formData.get("semester") ?? "");
  const fail = (message: string) =>
    ({ status: "error" as const, message, nameZh, nameEn, year, semester });

  if (nameZh.length < 1 || nameZh.length > 100) {
    return fail("中文課程名稱長度需為 1–100 字");
  }
  if (nameEn.length < 1 || nameEn.length > 200) {
    return fail("英文課程名稱長度需為 1–200 字");
  }
  const yearNum = Number(year);
  if (!Number.isInteger(yearNum) || yearNum < MIN_YEAR || yearNum > MAX_YEAR) {
    return fail(`學年度需為 ${MIN_YEAR}–${MAX_YEAR} 的整數`);
  }
  if (semester !== "1" && semester !== "2") {
    return fail("學期只能是上學期或下學期");
  }

  await db.insert(courses).values({ nameZh, nameEn, year: yearNum, semester: Number(semester) });

  refresh(); // re-render the course list
  return { status: "success", message: `已建立課程「${nameZh}」` };
}

/** Bound with the course id: `deleteCourse.bind(null, courseId)`. */
export async function deleteCourse(
  courseId: number,
): Promise<DeleteResult> {
  await requireTeacher();
  // Bound arguments come back from the client, so don't trust their type.
  if (!Number.isInteger(courseId)) return { error: "參數錯誤" };

  try {
    await db.transaction(async (tx) => {
      // FOR UPDATE, course and assignments: a submission or an assignment added meanwhile
      // waits, then fails its foreign key.
      await tx.select({ id: courses.id }).from(courses).where(eq(courses.id, courseId)).for("update");
      const owned = await tx
        .select({ id: assignments.id })
        .from(assignments)
        .where(eq(assignments.courseId, courseId))
        .for("update");
      // Every submission to its assignments and exams, students' grades included.
      if (owned.length > 0) {
        await tx.delete(submissions).where(inArray(submissions.assignmentId, owned.map((a) => a.id)));
      }
      // Members, invitations, assignments and their problem lists go with it (ON DELETE CASCADE).
      await tx.delete(courses).where(eq(courses.id, courseId));
    });
  } catch (err) {
    // Not expected: everything that refers to it is deleted above.
    if (isForeignKeyViolation(err)) return { error: `課程的作業${HAS_SUBMISSIONS}` };
    throw err;
  }

  refresh();
  return undefined;
}
