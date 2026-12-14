"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { and, count, eq, isNotNull, not, sql } from "drizzle-orm";
import { db } from "@/db";
import { checkTikz } from "@/lib/tikz";
import { isForeignKeyViolation, isUniqueViolation } from "@/db/errors";
import {
  assignmentKindEnum,
  assignmentProblems,
  assignments,
  problems,
  scoringModeEnum,
  submissions,
  testcases,
  type AssignmentKind,
  type ScoringMode,
} from "@/db/schema";
import { isTeacher, requireAssignmentManager, requireCourseManager } from "@/lib/auth";
import { problemHeldBack } from "@/lib/exam";
import { deleteAllSubmissions, HAS_SUBMISSIONS, hasKeptSubmissions, isKept, TEACHER_ONLY } from "@/lib/deletion";
import { parseIpRules } from "@/lib/exam";
import { ALL_LANGUAGES, languageNames, sortLanguages, type LanguageId } from "@/lib/languages";
import { problemLanguageListSql, problemLanguagesSql } from "@/lib/problem-languages";
import type { DeleteResult } from "@/components/delete-button";
import { DESCRIPTION_MAX, SCORE_MAX, TITLE_MAX, parseTaipeiInput, toTaipeiInput } from "@/lib/assignments";

// ── Assignments ─────────────────────────────────────────────────────────────

// scoring "" (not sent): proportional when creating, unchanged when editing.
// allowedIps null (not sent): none when creating, unchanged when editing.
// languages null (not sent): all when creating, unchanged when editing.
// autoRelease null (not sent: not an exam, or its results are already out): none when creating, unchanged when editing.
type AssignmentInput = {
  kind: string;
  scoring: string;
  languages: string[] | null;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  allowedIps: string | null;
  autoRelease: boolean | null;
};

/** The form field an error is about, to show it there; none = about the whole form. */
export type AssignmentField = keyof AssignmentInput;
type FieldError = { field?: AssignmentField; message: string };

// Success never comes back from creating: it goes to the new assignment's page.
export type CreateAssignmentState = ({ status: "error" } & FieldError & AssignmentInput) | undefined;

export type EditAssignmentState =
  | ({ status: "error"; version: string } & FieldError & AssignmentInput)
  | { status: "success"; message: string }
  | undefined;

function readAssignment(formData: FormData): AssignmentInput {
  return {
    kind: String(formData.get("kind") ?? ""),
    scoring: String(formData.get("scoring") ?? ""),
    // Unticked boxes send nothing: `languagesShown` tells "none ticked" from "not in the form".
    languages: formData.has("languagesShown") ? formData.getAll("languages").map(String) : null,
    title: String(formData.get("title") ?? "").trim(),
    description: String(formData.get("description") ?? "").replace(/\r\n/g, "\n").trimEnd(),
    startsAt: String(formData.get("startsAt") ?? ""),
    endsAt: String(formData.get("endsAt") ?? ""),
    allowedIps: formData.has("allowedIps")
      ? String(formData.get("allowedIps"))
          .replace(/\r\n/g, "\n")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .join("\n")
      : null,
    // Unticked sends nothing: `autoReleaseShown` tells "unticked" from "not in the form".
    autoRelease: formData.has("autoReleaseShown") ? formData.get("autoRelease") === "1" : null,
  };
}

/** What create and edit both check: returns the dates, or why not. In the order of the form. */
function checkAssignment({ kind, scoring, languages, title, description, startsAt, endsAt, allowedIps }: AssignmentInput):
  | { start: Date; end: Date }
  | Required<FieldError> {
  const no = (field: AssignmentField, message: string) => ({ field, message });
  if (!(assignmentKindEnum.enumValues as readonly string[]).includes(kind)) return no("kind", "類型不正確");
  if (title.length < 1 || title.length > TITLE_MAX) return no("title", `名稱長度需為 1–${TITLE_MAX} 字`);
  if (title.includes("\0")) return no("title", "名稱不能包含 NUL 字元");
  if (scoring !== "" && !(scoringModeEnum.enumValues as readonly string[]).includes(scoring)) return no("scoring", "計分方式不正確");
  if (languages !== null) {
    if (languages.length === 0) return no("languages", "至少要開放一種語言");
    if (sortLanguages(languages).length !== new Set(languages).size) return no("languages", "語言不正確");
  }
  const start = parseTaipeiInput(startsAt);
  if (!start) return no("startsAt", "開始時間格式不正確");
  const end = parseTaipeiInput(endsAt);
  if (!end) return no("endsAt", "截止時間格式不正確");
  if (end <= start) return no("endsAt", "截止時間必須晚於開始時間");
  if (allowedIps !== null) {
    if (allowedIps.length > 5000) return no("allowedIps", "考場 IP 最多 5000 字");
    const { errors } = parseIpRules(allowedIps);
    if (errors.length) return no("allowedIps", `考場 IP 格式不正確：${errors.slice(0, 3).join("、")}`);
  }
  if (description.length > DESCRIPTION_MAX) return no("description", `說明最多 ${DESCRIPTION_MAX} 字`);
  if (description.includes("\0")) return no("description", "說明不能包含 NUL 字元");
  return { start, end };
}

/** Bound with the course id: `createAssignment.bind(null, courseId)`. */
export async function createAssignment(
  courseId: number,
  _prev: CreateAssignmentState,
  formData: FormData,
): Promise<CreateAssignmentState> {
  const user = await requireCourseManager(courseId);

  const input = readAssignment(formData);
  const { kind, title, description } = input;
  const fail = (message: string, field?: AssignmentField) => ({ status: "error" as const, message, ...(field && { field }), ...input });

  // Bound arguments come back from the client, so don't trust their type.
  if (!Number.isInteger(courseId)) return fail("參數錯誤");
  const checked = checkAssignment(input);
  if ("message" in checked) return fail(checked.message, checked.field);
  const tikz = await checkTikz(input.description);
  if (tikz) return fail(tikz, "description");
  const { start, end } = checked;

  let created: number;
  try {
    [{ id: created }] = await db.insert(assignments).values({
      courseId,
      kind: kind as AssignmentKind,
      scoring: (input.scoring || "proportional") as ScoringMode,
      languages: input.languages ? sortLanguages(input.languages) : ALL_LANGUAGES,
      allowedIps: input.allowedIps ?? "",
      title,
      description,
      startsAt: start,
      endsAt: end,
      // Released at the end: hidden until then (src/lib/assignment-status.ts resultsHiddenSql).
      resultsReleasedAt: kind === "exam" && input.autoRelease ? end : null,
      createdBy: user.id,
    }).returning({ id: assignments.id });
  } catch (err) {
    if (isForeignKeyViolation(err)) return fail("課程不存在，可能已被刪除");
    throw err;
  }

  // Next comes adding problems, on the new assignment's page.
  redirect(`/dashboard/courses/${courseId}/assignments/${created}?created=1`);
}

/**
 * Bound: `updateAssignment.bind(null, courseId, assignmentId)`.
 * `version` is the updated_at the form was filled from: a stale form is refused.
 */
export async function updateAssignment(
  courseId: number,
  assignmentId: number,
  _prev: EditAssignmentState,
  formData: FormData,
): Promise<EditAssignmentState> {
  await requireCourseManager(courseId);

  const input = readAssignment(formData);
  const version = String(formData.get("version") ?? "");
  const fail = (message: string, field?: AssignmentField) => ({ status: "error" as const, message, ...(field && { field }), version, ...input });
  if (!Number.isInteger(courseId) || !Number.isInteger(assignmentId)) return fail("參數錯誤");
  const checked = checkAssignment(input);
  if ("message" in checked) return fail(checked.message, checked.field);
  const tikz = await checkTikz(input.description);
  if (tikz) return fail(tikz, "description");

  const error = await db.transaction(async (tx): Promise<FieldError | string | null> => {
    // FOR UPDATE also holds back new submissions until this is done.
    const [current] = await tx
      .select()
      .from(assignments)
      .where(and(eq(assignments.id, assignmentId), eq(assignments.courseId, courseId)))
      .for("update");
    if (!current) return "作業不存在，可能已被刪除";
    if (current.updatedAt.toISOString() !== version) {
      return "這份作業已被其他人修改，沒有儲存。請先複製你的內容再重新整理";
    }

    // Every problem must stay submittable in some language. Under the lock above, which
    // addAssignmentProblem takes too: a problem added meanwhile is seen.
    const languages = sortLanguages(input.languages ?? current.languages);
    const stranded = await unusableProblems(tx, assignmentId, languages);
    if (stranded) return { field: "languages", message: stranded };

    // The inputs stop at minutes: a time nobody changed keeps its seconds.
    const start = input.startsAt === toTaipeiInput(current.startsAt) ? current.startsAt : checked.start;
    const end = input.endsAt === toTaipeiInput(current.endsAt) ? current.endsAt : checked.end;
    if (end <= start) return { field: "endsAt", message: "截止時間必須晚於開始時間" };
    if (start !== current.startsAt && start.getTime() > Date.now()) {
      const [submitted] = await tx
        .select({ id: submissions.id })
        .from(submissions)
        .where(eq(submissions.assignmentId, assignmentId))
        .limit(1);
      if (submitted) return { field: "startsAt", message: "已有提交，開始時間不能改到未來（學生會看不到題目）" };
    }

    // 「截止時自動公布成績」: released at the (new) end, or not scheduled. Results already out
    // (by the database's clock) stay out: taking them back is 取消公布 on the grades page.
    const scheduled = input.autoRelease ? sql`${end.toISOString()}::timestamptz` : sql`NULL::timestamptz`;
    const resultsReleasedAt =
      input.kind === "exam" && input.autoRelease !== null
        ? sql`CASE WHEN ${assignments.resultsReleasedAt} <= now() THEN ${assignments.resultsReleasedAt} ELSE ${scheduled} END`
        : undefined;

    await tx
      .update(assignments)
      .set({
        resultsReleasedAt,
        kind: input.kind as AssignmentKind,
        scoring: (input.scoring || current.scoring) as ScoringMode,
        languages,
        allowedIps: input.allowedIps ?? current.allowedIps,
        title: input.title,
        description: input.description,
        startsAt: start,
        endsAt: end,
      })
      .where(eq(assignments.id, assignmentId));
    return null;
  });
  if (typeof error === "string") return fail(error);
  if (error) return fail(error.message, error.field);

  refresh();
  return { status: "success", message: "已儲存" };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Why some problem of the assignment couldn't be submitted in any of `languages`, or null. */
async function unusableProblems(tx: Tx, assignmentId: number, languages: LanguageId[]): Promise<string | null> {
  const list = sql`ARRAY[${sql.join(languages.map((l) => sql`${l}`), sql`, `)}]::language[]`;
  const rows = await tx
    .select({ id: problems.id, title: problems.title, can: problemLanguageListSql })
    .from(assignmentProblems)
    .innerJoin(problems, eq(problems.id, assignmentProblems.problemId))
    .where(and(eq(assignmentProblems.assignmentId, assignmentId), not(sql`${problemLanguagesSql} && ${list}`)));
  if (rows.length === 0) return null;
  const which = rows.map((r) => `#${r.id}「${r.title}」只能用 ${languageNames(r.can)}`).join("；");
  return `${which}：可用語言至少要包含其中一種，否則學生無法提交`;
}

/**
 * Bound: `deleteAssignment.bind(null, courseId, assignmentId)`; exams too. A teacher's
 * takes every submission with it; a TA's only deletes one nobody has submitted to.
 */
export async function deleteAssignment(courseId: number, assignmentId: number): Promise<DeleteResult> {
  const result = await removeAssignment(courseId, assignmentId);
  if (!result) refresh();
  return result;
}

/** The same, from the assignment's own page: back to the course's list after. */
export async function deleteAssignmentAndLeave(courseId: number, assignmentId: number): Promise<DeleteResult> {
  const result = await removeAssignment(courseId, assignmentId);
  if (result) return result;
  redirect(`/dashboard/courses/${courseId}/assignments`);
}

async function removeAssignment(courseId: number, assignmentId: number): Promise<DeleteResult> {
  const user = await requireCourseManager(courseId);
  if (!Number.isInteger(courseId) || !Number.isInteger(assignmentId)) return { error: "參數錯誤" };
  const teacher = isTeacher(user);

  try {
    const refused = await db.transaction(async (tx): Promise<string | null> => {
      // FOR UPDATE: a submission sent meanwhile waits, then fails its foreign key.
      const [found] = await tx
        .select({ id: assignments.id })
        .from(assignments)
        .where(and(eq(assignments.id, assignmentId), eq(assignments.courseId, courseId)))
        .for("update");
      if (!found) return null;
      if (teacher) await deleteAllSubmissions(tx, submissions.assignmentId, assignmentId);
      else if (await hasKeptSubmissions(tx, submissions.assignmentId, assignmentId)) return TEACHER_ONLY;
      // assignment_problems rows are removed by ON DELETE CASCADE; problems stay in the bank.
      await tx.delete(assignments).where(eq(assignments.id, assignmentId));
      return null;
    });
    if (refused) return { error: refused };
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: `這份作業${HAS_SUBMISSIONS}` };
    throw err;
  }

  return undefined;
}

// ── Problems of an assignment ───────────────────────────────────────────────

export type AddProblemState =
  | { status: "error"; message: string; problemId: string; score: string }
  | { status: "success"; message: string }
  | undefined;

/** Bound with the assignment id: `addAssignmentProblem.bind(null, assignmentId)`. */
export async function addAssignmentProblem(
  assignmentId: number,
  _prev: AddProblemState,
  formData: FormData,
): Promise<AddProblemState> {
  const user = await requireAssignmentManager(assignmentId);

  const problemIdRaw = String(formData.get("problemId") ?? "");
  const scoreRaw = String(formData.get("score") ?? "").trim();
  const fail = (message: string) =>
    ({ status: "error" as const, message, problemId: problemIdRaw, score: scoreRaw });

  if (!Number.isInteger(assignmentId)) return fail("參數錯誤");
  const problemId = Number(problemIdRaw);
  if (!problemIdRaw || !Number.isInteger(problemId)) return fail("請選擇題目");
  // Held back from this TA (an exam not yet started in a course they take): as if missing.
  if (!isTeacher(user) && (await problemHeldBack(user.id, problemId))) return fail("題目或作業不存在，可能已被刪除");
  const score = Number(scoreRaw);
  if (!scoreRaw || !Number.isInteger(score) || score < 0 || score > SCORE_MAX) {
    return fail(`配分需為 0–${SCORE_MAX} 的整數`);
  }

  try {
    const refused = await db.transaction(async (tx) => {
      // FOR SHARE: waits for an edit of the assignment's languages (FOR UPDATE) to finish.
      const [assignment] = await tx
        .select({ languages: assignments.languages })
        .from(assignments)
        .where(eq(assignments.id, assignmentId))
        .for("share");
      const [problem] = await tx
        .select({ can: problemLanguageListSql })
        .from(problems)
        .where(eq(problems.id, problemId));
      if (assignment && problem && !problem.can.some((l) => (assignment.languages as string[]).includes(l))) {
        return `這題只能用 ${languageNames(problem.can)}，這份作業開放的是 ${languageNames(assignment.languages)}：請先在作業設定加上可用語言`;
      }
      await tx.insert(assignmentProblems).values({
        assignmentId,
        problemId,
        // Append after the current last problem.
        position: sql`(SELECT coalesce(max(${assignmentProblems.position}), 0) + 1 FROM ${assignmentProblems} WHERE ${assignmentProblems.assignmentId} = ${assignmentId})`,
        score,
      });
      return null;
    });
    if (refused) return fail(refused);
  } catch (err) {
    if (isUniqueViolation(err)) return fail("這題已經在此作業中");
    if (isForeignKeyViolation(err)) return fail("題目或作業不存在，可能已被刪除");
    throw err;
  }

  // Allowed (cases can come later), but said: until then every submission gets 0 points.
  const [{ judgeable }] = await db
    .select({ judgeable: count() })
    .from(testcases)
    .where(and(eq(testcases.problemId, problemId), isNotNull(testcases.output)));
  refresh();
  return {
    status: "success",
    message:
      judgeable === 0
        ? `已加入題目 #${problemId}。注意：這題還沒有可 Judge 的測資，補上之前學生提交都會是 0 分`
        : `已加入題目 #${problemId}`,
  };
}

/**
 * Bound: `removeAssignmentProblem.bind(null, assignmentId, problemId)`. Only the link
 * goes; the problem stays in the bank. A teacher's takes the problem's submissions in
 * this assignment with it; a TA's only removes one nobody has submitted to.
 */
export async function removeAssignmentProblem(
  assignmentId: number,
  problemId: number,
): Promise<DeleteResult> {
  const user = await requireAssignmentManager(assignmentId);
  if (!Number.isInteger(assignmentId) || !Number.isInteger(problemId)) return { error: "參數錯誤" };
  const teacher = isTeacher(user);

  try {
    const refused = await db.transaction(async (tx): Promise<string | null> => {
      const here = and(eq(assignmentProblems.assignmentId, assignmentId), eq(assignmentProblems.problemId, problemId));
      // FOR UPDATE: a submission sent meanwhile (its foreign key is this row) waits, then fails.
      const [found] = await tx.select({ id: assignmentProblems.problemId }).from(assignmentProblems).where(here).for("update");
      if (!found) return null;
      const its = and(eq(submissions.assignmentId, assignmentId), eq(submissions.problemId, problemId));
      if (teacher) {
        // submission_results go with them (ON DELETE CASCADE).
        await tx.delete(submissions).where(its);
      } else {
        const [kept] = await tx.select({ id: submissions.id }).from(submissions).where(and(its, isKept)).limit(1);
        if (kept) return "這題在此作業已有學生提交，只有老師可以移除";
      }
      await tx.delete(assignmentProblems).where(here);
      return null;
    });
    if (refused) return { error: refused };
  } catch (err) {
    if (isForeignKeyViolation(err)) return { error: "這題在此作業已有提交，不能移除" };
    throw err;
  }

  refresh();
  return undefined;
}

/** `from` is the score the page showed: one changed meanwhile by someone else is kept. */
export async function updateProblemScore(
  assignmentId: number,
  problemId: number,
  from: number,
  to: number,
): Promise<DeleteResult> {
  await requireAssignmentManager(assignmentId);
  if (![assignmentId, problemId, from].every(Number.isInteger)) return { error: "參數錯誤" };
  if (!Number.isInteger(to) || to < 0 || to > SCORE_MAX) return { error: `配分需為 0–${SCORE_MAX} 的整數` };

  const changed = await db
    .update(assignmentProblems)
    .set({ score: to })
    .where(
      and(
        eq(assignmentProblems.assignmentId, assignmentId),
        eq(assignmentProblems.problemId, problemId),
        eq(assignmentProblems.score, from),
      ),
    )
    .returning({ id: assignmentProblems.problemId });
  if (changed.length === 0) return { error: "配分已被其他人修改，請重新整理" };

  refresh();
  return undefined;
}

/**
 * Bound: `setResultsReleased.bind(null, assignmentId, released)`. An exam's
 * students see their verdicts and scores only once released (src/lib/exam.ts);
 * releasing again later, or taking it back, is allowed.
 */
export async function setResultsReleased(assignmentId: number, released: boolean): Promise<DeleteResult> {
  await requireAssignmentManager(assignmentId);
  if (!Number.isInteger(assignmentId) || typeof released !== "boolean") return { error: "參數錯誤" };
  await db
    .update(assignments)
    .set({ resultsReleasedAt: released ? sql`now()` : null })
    .where(eq(assignments.id, assignmentId));
  refresh();
  return undefined;
}
