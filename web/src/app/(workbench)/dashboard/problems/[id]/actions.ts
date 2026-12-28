"use server";

import { refresh } from "next/cache";
import { and, asc, count, eq, inArray, isNotNull, isNull, notInArray, or, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { checkTikz } from "@/lib/tikz";
import {
  problemLanguages,
  problems,
  submissionResults,
  submissions,
  subtasks,
  testcases,
  type Language as StoredLanguage,
  type Problem,
  type ProblemMode,
} from "@/db/schema";
import { requireProblemStaff } from "@/lib/auth";
import type { DeleteResult } from "@/components/delete-button";
import { getLanguage, languageNames, MAX_SOURCE_BYTES, type LanguageId } from "@/lib/languages";
import { functionLanguages } from "@/lib/problem-templates";
import { MAX_QUEUED_PER_USER } from "@/lib/verdicts";
import {
  DESCRIPTION_MAX,
  MEMORY_LIMIT_MB,
  SUBTASK_NAME_MAX,
  SUBTASK_WEIGHT_MAX,
  SUBTASKS_MAX,
  TESTCASE_MAX_BYTES,
  TESTCASES_MAX,
  TIME_LIMIT_MS,
  TITLE_MAX,
} from "@/app/dashboard/problems/constants";
import { readFile, readSide } from "./testcase-input";
import { fieldLabels, languageField, parseLanguages, toFields, type Edits, type Field, type Fields } from "./fields";

const utf8Length = (s: string) => Buffer.byteLength(s, "utf8");

// Arguments come from the client: every one of them is re-checked.
const isId = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// ── Save ────────────────────────────────────────────────────────────────────

export type SaveResult =
  | { ok: false; error: string }
  | { ok: true; saved: Partial<Fields>; checkError: string | null };

function validate(f: Fields, changed: Set<Field>): string | null {
  for (const key of changed) {
    if (f[key].includes("\0")) return `${fieldLabels[key]}不能包含 NUL 字元`;
  }
  if (f.title.length < 1 || f.title.length > TITLE_MAX) return `題目名稱長度需為 1–${TITLE_MAX} 字`;
  if (f.description.length > DESCRIPTION_MAX) return `題目敘述最多 ${DESCRIPTION_MAX} 字`;
  const time = Number(f.timeLimitMs);
  if (changed.has("timeLimitMs") && (!Number.isInteger(time) || time < TIME_LIMIT_MS.min || time > TIME_LIMIT_MS.max)) {
    return `時間限制需為 ${TIME_LIMIT_MS.min}–${TIME_LIMIT_MS.max} ms 的整數`;
  }
  const memory = Number(f.memoryLimitMb);
  if (
    changed.has("memoryLimitMb") &&
    (!Number.isInteger(memory) || memory < MEMORY_LIMIT_MB.min || memory > MEMORY_LIMIT_MB.max)
  ) {
    return `記憶體限制需為 ${MEMORY_LIMIT_MB.min}–${MEMORY_LIMIT_MB.max} MB 的整數`;
  }
  for (const key of changed) {
    if (key !== "languages" && key !== "title" && key !== "description" && Buffer.byteLength(f[key], "utf8") > MAX_SOURCE_BYTES) {
      return `${fieldLabels[key]}最多 ${MAX_SOURCE_BYTES / 1024} KB`;
    }
  }
  if (f.mode !== "program" && f.mode !== "function") return "題型不正確";
  const languages = parseLanguages(f.languages);
  if (languages.join(",") !== f.languages) return "語言不正確";
  if (f.mode === "function") {
    if (languages.length === 0) return "函式題至少要有一種語言";
    for (const l of languages) {
      const { label } = getLanguage(l);
      if (!f[languageField("starter", l)].trim()) return `${label} 需要學生起始碼（函式簽名）`;
      const rule = functionLanguages[l];
      if (!rule.includes.test(f[languageField("driver", l)])) return `${label} 的 Judge main 需要有一行 ${rule.includeLine}`;
    }
  }
  return null;
}

function normalize(key: Field, value: string): string {
  const s = value.replace(/\r\n/g, "\n");
  if (key === "title") return s.trim();
  if (key === "description") return s.trimEnd();
  if (key === "timeLimitMs" || key === "memoryLimitMb" || key === "languages") return s.trim();
  return s.trim() === "" ? "" : s;
}

/**
 * Saves only the edited fields, each only if it still is what the edit started
 * from; with `verify`, also queues a check of what is then stored.
 */
export async function saveWorkbench(problemId: number, edits: Edits, verify: boolean): Promise<SaveResult> {
  const user = await requireProblemStaff(problemId);
  if (!isId(problemId) || typeof edits !== "object" || edits === null) return { ok: false, error: "參數錯誤" };
  const entries = Object.entries(edits) as [Field, { from: string; to: string }][];
  for (const [key, edit] of entries) {
    if (!Object.hasOwn(fieldLabels, key) || typeof edit?.from !== "string" || typeof edit?.to !== "string") {
      return { ok: false, error: "參數錯誤" };
    }
  }

  // Before the transaction: TeX takes a while, and the problem stays locked in it.
  const description = edits.description;
  if (description) {
    const tikz = await checkTikz(normalize("description", description.to));
    if (tikz) return { ok: false, error: tikz };
  }

  const result = await db.transaction(async (tx): Promise<SaveResult> => {
    const problem = await lockProblem(tx, problemId);
    if (!problem) return { ok: false, error: "題目不存在，可能已被刪除" };

    const rows = await tx.select().from(problemLanguages).where(eq(problemLanguages.problemId, problemId));
    const next = toFields(problem, rows);
    const saved: Partial<Fields> = {};
    const conflicts: string[] = [];
    for (const [key, { from, to }] of entries) {
      const value = normalize(key, to);
      if (next[key] !== from && next[key] !== value) conflicts.push(fieldLabels[key]);
      saved[key] = value;
    }
    if (conflicts.length > 0) {
      return { ok: false, error: `${conflicts.join("、")}已被其他人修改，沒有儲存。請先複製你的內容再重新整理` };
    }
    Object.assign(next, saved);
    const changed = new Set(entries.map(([key]) => key));
    const error = validate(next, changed);
    if (error) return { ok: false, error };

    if (changed.size > 0) {
      const set: Partial<Problem> = {};
      if (changed.has("title")) set.title = next.title;
      if (changed.has("description")) set.description = next.description;
      if (changed.has("timeLimitMs")) set.timeLimitMs = Number(next.timeLimitMs);
      if (changed.has("memoryLimitMb")) set.memoryLimitKb = Number(next.memoryLimitMb) * 1024;
      if (changed.has("mode")) set.mode = next.mode as ProblemMode;
      if (changed.has("referenceCode")) {
        set.referenceCode = next.referenceCode || null;
        set.referenceLanguage = next.referenceCode ? "cpp" : null;
      }
      if (Object.keys(set).length > 0) await tx.update(problems).set(set).where(eq(problems.id, problemId));
      await saveLanguages(tx, problemId, rows, next, changed);
    }
    return { ok: true, saved, checkError: verify ? await queueCheck(tx, problemId, user.id) : null };
  });

  if (result.ok) refresh();
  return result;
}

/**
 * A function problem's languages: the rows of `next.languages`, each with its code;
 * a language taken out loses its row (its code stays on the staff's screen until
 * they leave). Rows only change when something of theirs was edited, so that the
 * revision (trigger, migration 0025) only moves for a real change.
 */
async function saveLanguages(
  tx: Tx,
  problemId: number,
  rows: { language: StoredLanguage }[],
  next: Fields,
  changed: Set<Field>,
) {
  const wanted = parseLanguages(next.languages);
  const had = new Set(rows.map((r) => r.language as string));
  const gone = [...had].filter((l) => !wanted.includes(l as LanguageId));
  if (gone.length > 0) {
    await tx
      .delete(problemLanguages)
      .where(and(eq(problemLanguages.problemId, problemId), inArray(problemLanguages.language, gone as StoredLanguage[])));
  }
  for (const l of wanted) {
    const keys = [languageField("starter", l), languageField("driver", l), languageField("reference", l)];
    if (had.has(l) && !keys.some((key) => changed.has(key))) continue;
    const values = {
      starterCode: next[keys[0]],
      driverCode: next[keys[1]],
      referenceCode: next[keys[2]] || null,
    };
    await tx
      .insert(problemLanguages)
      .values({ problemId, language: l, ...values })
      .onConflictDoUpdate({ target: [problemLanguages.problemId, problemLanguages.language], set: values });
  }
}

// ── Checks ──────────────────────────────────────────────────────────────────

async function lockProblem(tx: Tx, problemId: number) {
  const [problem] = await tx.select().from(problems).where(eq(problems.id, problemId)).limit(1).for("no key update");
  return problem;
}

/**
 * Queues the stored references at the current revision: a whole program's, or each
 * language's of a function problem (each must pass on its own). Returns why not, if not.
 */
async function queueCheck(tx: Tx, problemId: number, userId: number): Promise<string | null> {
  // Read again: writes earlier in the transaction bump the revision.
  const problem = await lockProblem(tx, problemId);
  if (!problem) return "題目不存在，可能已被刪除";

  let references: { language: StoredLanguage; code: string }[];
  let missing: string[] = [];
  if (problem.mode === "function") {
    const rows = await tx.select().from(problemLanguages).where(eq(problemLanguages.problemId, problemId));
    references = rows.flatMap((r) => (r.referenceCode ? [{ language: r.language, code: r.referenceCode }] : []));
    missing = rows.filter((r) => !r.referenceCode).map((r) => r.language);
  } else {
    references = problem.referenceCode ? [{ language: problem.referenceLanguage ?? "cpp", code: problem.referenceCode }] : [];
  }
  if (references.length === 0) return "還沒有參考解，無法驗證";
  const lacking = missing.length > 0 ? `${languageNames(missing)} 還沒有參考解，沒有驗證` : null;

  const queued = await tx
    .select({ revision: submissions.checkRevision, problemId: submissions.problemId, language: submissions.language })
    .from(submissions)
    .where(and(isNotNull(submissions.checkRevision), inArray(submissions.verdict, ["PENDING", "JUDGING"]),
      or(eq(submissions.problemId, problemId), eq(submissions.userId, userId))));
  const waiting = (language: string) =>
    queued.some((q) => q.problemId === problemId && q.revision === problem.judgeRevision && q.language === language);
  const toQueue = references.filter((r) => !waiting(r.language));
  if (toQueue.length === 0) return lacking;
  // A check per language: they count together, but one problem's are never cut in half.
  if (queued.length > 0 && queued.length + toQueue.length > MAX_QUEUED_PER_USER) return "還有驗證在等待 Judge，請稍候";

  // Checks keep outputs, so don't let them pile up. The last pass at this revision
  // stays: the worker relies on it while the new one runs.
  await tx.delete(submissions).where(
    and(
      eq(submissions.problemId, problemId),
      isNotNull(submissions.checkRevision),
      notInArray(submissions.verdict, ["PENDING", "JUDGING"]),
      or(
        ne(submissions.checkRevision, problem.judgeRevision),
        ne(submissions.verdict, "AC"),
        sql`${submissions.score} IS DISTINCT FROM 100`,
      ),
    ),
  );
  await tx.insert(submissions).values(
    toQueue.map((r) => ({
      userId,
      problemId,
      language: r.language,
      code: r.code,
      checkRevision: problem.judgeRevision,
    })),
  );
  return lacking;
}

export type SimpleResult = { error: string } | { message: string };

/**
 * Stores the reference's outputs as the answers of cases that have none, as
 * picked by the staff from a check, and checks again.
 */
export async function acceptAnswers(problemId: number, checkId: number, testcaseIds: number[]): Promise<SimpleResult> {
  const user = await requireProblemStaff(problemId);
  if (!isId(problemId) || !isId(checkId) || !Array.isArray(testcaseIds)) return { error: "參數錯誤" };
  if (testcaseIds.length === 0 || testcaseIds.length > TESTCASES_MAX || !testcaseIds.every(isId)) {
    return { error: "請選擇要填入的答案" };
  }

  const result = await db.transaction(async (tx): Promise<SimpleResult> => {
    const problem = await lockProblem(tx, problemId);
    if (!problem) return { error: "題目不存在，可能已被刪除" };
    const [run] = await tx
      .select({ revision: submissions.checkRevision })
      .from(submissions)
      .where(and(eq(submissions.id, checkId), eq(submissions.problemId, problemId)));
    if (!run || run.revision !== problem.judgeRevision) return { error: "題目在驗證之後改過了，請重新驗證" };

    const filled = await tx
      .update(testcases)
      .set({ output: sql`${submissionResults.actualOutput}` })
      .from(submissionResults)
      .where(
        and(
          eq(submissionResults.submissionId, checkId),
          eq(submissionResults.testcaseId, testcases.id),
          isNull(submissionResults.verdict),
          isNotNull(submissionResults.actualOutput),
          eq(testcases.problemId, problemId),
          isNull(testcases.output),
          inArray(testcases.id, testcaseIds),
        ),
      )
      .returning({ id: testcases.id });
    if (filled.length === 0) return { error: "沒有可以填入的答案" };
    const error = await queueCheck(tx, problemId, user.id);
    return { message: `已填入 ${filled.length} 筆答案，${error ?? "重新驗證中"}` };
  });
  refresh();
  return result;
}

/** The whole output of a case in a check, to look at before accepting it. */
export async function loadCheckOutput(problemId: number, checkId: number, position: number): Promise<string | null> {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || !isId(checkId) || !isId(position)) return null;
  const [row] = await db
    .select({ output: submissionResults.actualOutput })
    .from(submissionResults)
    .innerJoin(submissions, eq(submissions.id, submissionResults.submissionId))
    .where(
      and(
        eq(submissions.id, checkId),
        eq(submissions.problemId, problemId),
        isNotNull(submissions.checkRevision),
        eq(submissionResults.position, position),
      ),
    );
  return row?.output ?? null;
}

// ── Editing a test case ─────────────────────────────────────────────────────

const versionSql = sql<string>`md5(${testcases.input}) || coalesce(md5(${testcases.output}), '-')`;

export async function loadTestcase(problemId: number, testcaseId: number) {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || !isId(testcaseId)) return null;
  const [row] = await db
    .select({ input: testcases.input, output: testcases.output, version: versionSql })
    .from(testcases)
    .where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
  return row ?? null;
}

export async function updateTestcase(
  problemId: number,
  testcaseId: number,
  version: string,
  formData: FormData,
): Promise<SimpleResult> {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || !isId(testcaseId) || typeof version !== "string") return { error: "參數錯誤" };
  const input = await readSide(formData, "input");
  if (typeof input !== "string") return input;
  const output = await readSide(formData, "output");
  if (typeof output !== "string") return output;
  if (input.includes("\0") || output.includes("\0")) return { error: "測資不能包含 NUL 字元" };
  if ([input, output].some((s) => Buffer.byteLength(s, "utf8") > TESTCASE_MAX_BYTES)) {
    return { error: "輸入與輸出各自最多 3 MB" };
  }

  const result = await db.transaction(async (tx): Promise<SimpleResult> => {
    // Problem first, like every other writer here: the trigger updates it too.
    if (!(await lockProblem(tx, problemId))) return { error: "題目不存在，可能已被刪除" };
    const [current] = await tx
      .select({ output: testcases.output, version: versionSql })
      .from(testcases)
      .where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
    if (!current || current.version !== version) return { error: "這筆測資已被其他人修改或刪除，沒有儲存" };

    // Blank = no answer, unless the answer already is an empty output left as it was.
    const answer = output.trim() === "" && output !== current.output ? null : output;
    await tx.update(testcases).set({ input, output: answer }).where(eq(testcases.id, testcaseId));
    const [{ n }] = await tx
      .select({ n: count() })
      .from(testcases)
      .where(and(eq(testcases.problemId, problemId), isNull(testcases.output)));
    return { message: n > 0 ? `已儲存，${n} 筆測資還沒有答案` : "已儲存" };
  });
  refresh();
  return result;
}

// ── Test cases ──────────────────────────────────────────────────────────────

export type TestcaseFormState =
  | { status: "error"; message: string; input: string; output: string; isSample: boolean }
  | { status: "success"; message: string }
  | undefined;

/** Bound: `addTestcase.bind(null, problemId)`. Appended after the last case. */
export async function addTestcase(
  problemId: number,
  _prev: TestcaseFormState,
  formData: FormData,
): Promise<TestcaseFormState> {
  await requireProblemStaff(problemId);

  const rawInput = String(formData.get("input") ?? "");
  const rawOutput = String(formData.get("output") ?? "");
  const isSample = formData.get("isSample") === "on";
  const fail = (message: string) =>
    ({ status: "error" as const, message, input: rawInput, output: rawOutput, isSample });

  if (!isId(problemId)) return fail("參數錯誤");
  const input = await readSide(formData, "input");
  if (typeof input !== "string") return fail(input.error);
  const output = await readSide(formData, "output");
  if (typeof output !== "string") return fail(output.error);
  if (utf8Length(input) > TESTCASE_MAX_BYTES || utf8Length(output) > TESTCASE_MAX_BYTES) {
    return fail("輸入與輸出各自最多 3 MB");
  }

  // Under the problem's lock, as every test case change: two adds at once can't both
  // pass the limit or take the same position.
  const added = await appendTestcases(problemId, [{ input, output, isSample }]);
  if (typeof added === "string") return fail(added);

  refresh();
  return { status: "success", message: `已新增第 ${added} 筆測資` };
}

type NewCase = { input: string; output: string; isSample: boolean; name?: string; subtask?: string };

/**
 * Appends all of `cases` or none; subtasks they name that aren't there yet are made, with
 * weight 1. Returns how many cases the problem then has, or why not.
 */
function appendTestcases(problemId: number, cases: NewCase[]): Promise<number | string> {
  return db.transaction(async (tx) => {
    if (!(await lockProblem(tx, problemId))) return "題目不存在，可能已被刪除";
    const [{ n, last }] = await tx
      .select({ n: count(), last: sql<number>`coalesce(max(${testcases.position}), 0)::int` })
      .from(testcases)
      .where(eq(testcases.problemId, problemId));
    if (n + cases.length > TESTCASES_MAX) return `每題最多 ${TESTCASES_MAX} 筆測資`;
    const refused = await addSubtasks(tx, problemId, cases.flatMap((c) => (c.subtask ? [{ name: c.subtask, weight: 1 }] : [])));
    if (refused) return refused;
    await tx.insert(testcases).values(
      cases.map(({ input, output, isSample, name, subtask }, i) => ({
        problemId,
        input,
        // Blank = no answer yet: filled from a check of the reference.
        output: output.trim() === "" ? null : output,
        isSample,
        name: name || null,
        groupName: subtask || null,
        position: last + 1 + i,
      })),
    );
    return n + cases.length;
  });
}

/**
 * One batch of 匯入檔案: files `input0`, `output0` (left out: no answer yet), `input1`…
 * in order, `name0` and `subtask0` (blank: none) of each, and `sample` with the number of
 * each case students see. All or nothing.
 */
export async function importTestcases(problemId: number, formData: FormData): Promise<SimpleResult> {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || !(formData instanceof FormData)) return { error: "參數錯誤" };

  const samples = new Set(formData.getAll("sample"));
  const cases: NewCase[] = [];
  for (let i = 0; formData.has(`input${i}`); i++) {
    if (i >= TESTCASES_MAX) return { error: `每題最多 ${TESTCASES_MAX} 筆測資` };
    const inputFile = formData.get(`input${i}`);
    const outputFile = formData.get(`output${i}`);
    if (!(inputFile instanceof File) || (outputFile !== null && !(outputFile instanceof File))) return { error: "參數錯誤" };
    const input = await readFile(inputFile, `「${inputFile.name}」`);
    if (typeof input !== "string") return input;
    const output = outputFile ? await readFile(outputFile, `「${outputFile.name}」`) : "";
    if (typeof output !== "string") return output;
    const name = String(formData.get(`name${i}`) ?? "").trim().slice(0, 100);
    if (name.includes("\0")) return { error: "參數錯誤" };
    const subtask = String(formData.get(`subtask${i}`) ?? "").trim();
    const wrong = subtask ? subtaskNameError(subtask) : null;
    if (wrong) return { error: wrong };
    cases.push({ input, output, isSample: samples.has(String(i)), name, subtask });
  }
  if (cases.length === 0) return { error: "沒有可匯入的測資" };

  const added = await appendTestcases(problemId, cases);
  if (typeof added === "string") return { error: added };
  refresh();
  return { message: `已匯入 ${cases.length} 筆測資` };
}

/** Bound: `deleteTestcase.bind(null, problemId, testcaseId)`. */
export async function deleteTestcase(problemId: number, testcaseId: number): Promise<DeleteResult> {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || !isId(testcaseId)) return { error: "參數錯誤" };
  await db.transaction(async (tx) => {
    // Problem first: the revision trigger updates it.
    await lockProblem(tx, problemId);
    await tx.delete(testcases).where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
  });
  refresh();
  return undefined;
}

/**
 * Bound: `setSample.bind(null, problemId, testcaseId, sample)`. Samples are shown to students.
 * Sets the value the button asked for rather than flipping it: a stale tab's
 * 「取消」 must never publish a case someone else has hidden meanwhile
 * (verification/sample_toggle.py checks both against every interleaving).
 */
export async function setSample(problemId: number, testcaseId: number, sample: boolean): Promise<DeleteResult> {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || !isId(testcaseId) || typeof sample !== "boolean") return { error: "參數錯誤" };
  await db
    .update(testcases)
    .set({ isSample: sample })
    .where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
  refresh();
  return undefined;
}

// ── Subtasks ────────────────────────────────────────────────────────────────
// None of these moves the judge revision (its triggers look at what is judged, not at
// how it counts): the reference needn't be checked again. Past grades follow at once.

const subtaskNameError = (name: string): string | null =>
  name.length < 1 || name.length > SUBTASK_NAME_MAX || name.includes("\0") ? `子題名稱長度需為 1–${SUBTASK_NAME_MAX} 字` : null;

function subtaskError(name: unknown, weight: unknown): string | null {
  if (typeof name !== "string") return "參數錯誤";
  if (!Number.isInteger(weight) || (weight as number) < 1 || (weight as number) > SUBTASK_WEIGHT_MAX) {
    return `比重需為 1–${SUBTASK_WEIGHT_MAX} 的整數`;
  }
  return subtaskNameError(name.trim());
}

const subtaskAt = (problemId: number, name: string) => and(eq(subtasks.problemId, problemId), eq(subtasks.name, name));

const subtaskNames = async (tx: Tx, problemId: number) =>
  (
    await tx
      .select({ name: subtasks.name })
      .from(subtasks)
      .where(eq(subtasks.problemId, problemId))
      .orderBy(asc(subtasks.position), asc(subtasks.name))
  ).map((s) => s.name);

/** Adds those that aren't there yet, last, in natural order. Under the problem's lock. Returns why not, if not. */
async function addSubtasks(tx: Tx, problemId: number, wanted: { name: string; weight: number }[]): Promise<string | null> {
  if (wanted.length === 0) return null;
  const has = new Set(await subtaskNames(tx, problemId));
  const fresh = [...new Map(wanted.filter((s) => !has.has(s.name)).map((s) => [s.name, s])).values()];
  if (fresh.length === 0) return null;
  if (has.size + fresh.length > SUBTASKS_MAX) return `每題最多 ${SUBTASKS_MAX} 個子題`;
  const [{ last }] = await tx
    .select({ last: sql<number>`coalesce(max(${subtasks.position}), 0)::int` })
    .from(subtasks)
    .where(eq(subtasks.problemId, problemId));
  fresh.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  await tx.insert(subtasks).values(fresh.map((s, i) => ({ problemId, ...s, position: last + 1 + i })));
  return null;
}

/** Runs `change` under the problem's lock; it returns why not, or null when done. */
async function changeSubtasks(problemId: number, change: (tx: Tx) => Promise<string | null>): Promise<DeleteResult> {
  const error = await db.transaction(async (tx) => {
    if (!(await lockProblem(tx, problemId))) return "題目不存在，可能已被刪除";
    return change(tx);
  });
  if (error) return { error };
  refresh();
  return undefined;
}

export async function addSubtask(problemId: number, name: string, weight: number): Promise<DeleteResult> {
  await requireProblemStaff(problemId);
  if (!isId(problemId)) return { error: "參數錯誤" };
  const wrong = subtaskError(name, weight);
  if (wrong) return { error: wrong };
  const wanted = name.trim();
  return changeSubtasks(problemId, async (tx) => {
    if ((await subtaskNames(tx, problemId)).includes(wanted)) return `已經有子題「${wanted}」`;
    return addSubtasks(tx, problemId, [{ name: wanted, weight }]);
  });
}

/** Renames it (its cases follow: the foreign key) and sets its weight. */
export async function updateSubtask(problemId: number, name: string, to: { name: string; weight: number }): Promise<DeleteResult> {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || typeof name !== "string" || typeof to !== "object" || to === null) return { error: "參數錯誤" };
  const wrong = subtaskError(to.name, to.weight);
  if (wrong) return { error: wrong };
  const wanted = to.name.trim();
  return changeSubtasks(problemId, async (tx) => {
    const names = await subtaskNames(tx, problemId);
    if (!names.includes(name)) return `子題「${name}」已被刪除或改名，請重新整理`;
    if (wanted !== name && names.includes(wanted)) return `已經有子題「${wanted}」`;
    await tx.update(subtasks).set({ name: wanted, weight: to.weight }).where(subtaskAt(problemId, name));
    return null;
  });
}

/** Bound: `deleteSubtask.bind(null, problemId, name)`. Only an empty one. */
export async function deleteSubtask(problemId: number, name: string): Promise<DeleteResult> {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || typeof name !== "string") return { error: "參數錯誤" };
  return changeSubtasks(problemId, async (tx) => {
    const [{ n }] = await tx
      .select({ n: count() })
      .from(testcases)
      .where(and(eq(testcases.problemId, problemId), eq(testcases.groupName, name)));
    if (n > 0) return `還有 ${n} 筆測資在這個子題，請先移走`;
    await tx.delete(subtasks).where(subtaskAt(problemId, name));
    return null;
  });
}

/** Swaps it with the one before (`up`) or after it. */
export async function moveSubtask(problemId: number, name: string, up: boolean): Promise<DeleteResult> {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || typeof name !== "string" || typeof up !== "boolean") return { error: "參數錯誤" };
  return changeSubtasks(problemId, async (tx) => {
    const names = await subtaskNames(tx, problemId);
    const from = names.indexOf(name);
    const to = from + (up ? -1 : 1);
    if (from < 0 || to < 0 || to >= names.length) return null;
    [names[from], names[to]] = [names[to], names[from]];
    for (const [i, each] of names.entries()) {
      await tx.update(subtasks).set({ position: i + 1 }).where(subtaskAt(problemId, each));
    }
    return null;
  });
}

/** Puts a case in a subtask, or in none (null). */
export async function setTestcaseSubtask(problemId: number, testcaseId: number, name: string | null): Promise<DeleteResult> {
  await requireProblemStaff(problemId);
  if (!isId(problemId) || !isId(testcaseId) || (name !== null && typeof name !== "string")) return { error: "參數錯誤" };
  return changeSubtasks(problemId, async (tx) => {
    if (name !== null && !(await subtaskNames(tx, problemId)).includes(name)) return `子題「${name}」已被刪除或改名，請重新整理`;
    await tx
      .update(testcases)
      .set({ groupName: name })
      .where(and(eq(testcases.id, testcaseId), eq(testcases.problemId, problemId)));
    return null;
  });
}
