"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState, useTransition } from "react";
import { AutoRefresh } from "@/app/(app)/submissions/auto-refresh";
import type { ProblemMode } from "@/db/schema";
import { PurgeButton } from "@/components/purge-button";
import { fieldClass, primaryButtonClass } from "@/components/form-styles";
import { Markdown } from "@/components/markdown";
import { ThemeToggle } from "@/components/theme-toggle";
import { ProblemStatement } from "@/components/problem-statement";
import { Select } from "@/components/select";
import { Split } from "@/components/split";
import { ALL_LANGUAGES, DEFAULT_LANGUAGE, getLanguage, type LanguageId } from "@/lib/languages";
import { functionLanguages, studentTemplate } from "@/lib/problem-templates";
import { isFinal } from "@/lib/verdicts";
import { deleteProblem } from "@/app/dashboard/problems/actions";
import { DESCRIPTION_MAX, MEMORY_LIMIT_MB, TIME_LIMIT_MS, TITLE_MAX } from "@/app/dashboard/problems/constants";
import { saveWorkbench, type SaveResult } from "./actions";
import { CasesPanel } from "./cases-panel";
import { CheckPanel } from "./check-panel";
import type { Check, Workbench as Data } from "./data";
import { codeParts, fieldLabels, languageField, parseLanguages, type CodePart, type Field, type Fields } from "./fields";
import { BackToBank, linkButtonClass, PaneTabs } from "./ui";
import { useEdits } from "./use-edits";
import { useUnsavedWarning } from "./use-unsaved-warning";
import { Flash } from "@/components/flash";

const SourceEditor = dynamic(() => import("@/components/source-editor").then((m) => m.SourceEditor), {
  ssr: false,
  loading: () => <p className="p-3 text-sm text-zinc-500">載入編輯器…</p>,
});

type LeftTab = "statement" | "cases" | "settings";
/** A whole program: the template students get (read-only), and the reference. */
type ProgramTab = "template" | "referenceCode";

const MODE_OPTIONS = [
  { value: "program", label: "完整程式（學生寫 main）" },
  { value: "function", label: "函式題（學生只寫函式）" },
] as const;

const codeHints: Record<CodePart, string> = {
  starter: "學生編輯器一開始的內容，也會以「函式簽名」顯示在題目頁。已經有草稿的學生要按「還原範本」才會換成新版。",
  driver: "學生看不到原始碼。讀入測資、呼叫學生的函式、印出答案。",
  reference: "學生看不到。按「儲存並驗證」就會用它跑所有測資；每種語言都要有參考解並通過驗證。",
};

/** Why the driver must hold no answers: how the student's code can reach it. */
const driverReach: Record<LanguageId, string> = {
  c: "它和學生程式編譯成同一個程式，裡面的常數（字串、數字）學生仍有辦法取得，所以不要放答案。",
  cpp: "它和學生程式編譯成同一個程式，裡面的常數（字串、數字）學生仍有辦法取得，所以不要放答案。",
  python: "它（main.py）和學生的 solution.py 放在同一個資料夾執行，學生程式讀得到它，所以不要放答案。",
};

const paneClass =
  "flex min-w-0 flex-col overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800 @4xl:min-h-0 @4xl:flex-1";

type Readiness = { text: string; tone: "ok" | "warn" | "busy" };

function checkReadiness(check: Check | null, cases: number, dirty: boolean): Readiness {
  if (check && !isFinal(check.verdict)) return { text: "驗證中", tone: "busy" };
  if (!check) return { text: "未驗證", tone: "warn" };
  if (check.stale || dirty) return { text: "需要重新驗證", tone: "warn" };
  if (check.verdict === "CE") return { text: "驗證失敗：無法編譯", tone: "warn" };
  if (check.verdict !== "AC") return { text: `驗證失敗：${check.verdict}`, tone: "warn" };
  if (check.score !== 100 || cases === 0) return { text: "等待確認答案", tone: "warn" };
  return { text: "已驗證", tone: "ok" };
}

/** Ready only when every language's reference is: else the first that isn't, named. */
function readiness({ cases, checks }: Data, dirty: boolean): Readiness {
  if (checks.length === 0) return { text: "還沒有語言", tone: "warn" };
  const each = checks.map((c) => ({ language: c.language, ...checkReadiness(c.check, cases.length, dirty) }));
  const named = (r: (typeof each)[number]) =>
    checks.length > 1 && r.language ? { ...r, text: `${getLanguage(r.language).label}：${r.text}` } : r;
  const busy = each.find((r) => r.tone === "busy");
  if (busy) return { text: "驗證中", tone: "busy" };
  const warn = each.find((r) => r.tone === "warn");
  return warn ? named(warn) : { text: "已驗證", tone: "ok" };
}

const toneClass = {
  ok: "bg-success-soft text-success-strong",
  warn: "bg-warning-soft text-warning-strong",
  busy: "bg-info-soft text-info-strong",
};

/** `teacher`: may delete it with everything that uses it (the server checks). */
export function Workbench({ data, teacher }: { data: Data; teacher: boolean }) {
  const { edits, values, change, markSaved } = useEdits(data.fields);
  const [studentView, setStudentView] = useState(false);
  const [left, setLeft] = useState<LeftTab>("statement");
  const [preview, setPreview] = useState(false);
  const [programTab, setProgramTab] = useState<ProgramTab>("referenceCode");
  const [codePart, setCodePart] = useState<CodePart>("reference");
  const [chosenLanguage, setCodeLanguage] = useState<LanguageId>(data.savedLanguages[0] ?? DEFAULT_LANGUAGE);
  const [chosenCheck, setCheckLanguage] = useState<LanguageId | null>(null);
  const [result, setResult] = useState<SaveResult>();
  const [saving, startSave] = useTransition();

  const mode = values.mode as ProblemMode;
  const languages = parseLanguages(values.languages);
  // The language whose code is shown: the one picked, while it is still there.
  const codeLanguage = languages.includes(chosenLanguage) ? chosenLanguage : (languages[0] ?? DEFAULT_LANGUAGE);
  const shownCheck =
    data.checks.find((c) => c.language === (chosenCheck ?? codeLanguage)) ?? data.checks[0] ?? { language: null, check: null };
  const changed = Object.keys(edits) as Field[];
  const dirty = changed.length > 0;
  useUnsavedWarning(dirty);
  // Title and statement don't affect judging.
  const status = readiness(data, changed.some((key) => key !== "title" && key !== "description"));
  const judging = data.checks.some((c) => c.check !== null && !isFinal(c.check.verdict));
  const hasReference =
    mode === "function"
      ? languages.some((l) => values[languageField("reference", l)].trim())
      : values.referenceCode.trim() !== "";
  const unanswered = data.cases.filter((c) => c.output === null).length;
  const live = data.usages.filter((u) => u.status === "open").length;

  const save = (verify: boolean) =>
    startSave(async () => {
      const sent = edits;
      let saved: SaveResult;
      try {
        saved = await saveWorkbench(data.id, sent, verify);
      } catch {
        saved = { ok: false, error: "連線失敗，沒有確認是否儲存，內容仍保留在畫面上" };
      }
      // Together with the refreshed data, or the editors would flash the old text.
      startSave(() => {
        setResult(saved);
        if (saved.ok) markSaved(sent, saved.saved);
      });
    });

  const parts = (l: LanguageId) => (Object.keys(codeParts) as CodePart[]).map((part) => languageField(part, l));

  /** A language added starts from the examples, unless it still has code on screen. */
  const addLanguage = (l: LanguageId) => {
    change("languages", ALL_LANGUAGES.filter((x) => x === l || languages.includes(x)).join(","));
    if (!values[languageField("starter", l)]) change(languageField("starter", l), functionLanguages[l].starter);
    if (!values[languageField("driver", l)]) change(languageField("driver", l), functionLanguages[l].driver);
    setCodeLanguage(l);
    setCodePart("starter");
  };

  /** Saving then deletes its code; until then adding it back brings the code back. */
  const removeLanguage = (l: LanguageId) => {
    change("languages", languages.filter((x) => x !== l).join(","));
    // Examples that were only just filled in aren't worth keeping.
    for (const key of parts(l)) if (edits[key]?.from === "") change(key, "");
  };

  const switchMode = (next: ProblemMode) => {
    change("mode", next);
    if (next === "function") {
      if (languages.length === 0) addLanguage(DEFAULT_LANGUAGE);
      else setCodePart("starter");
    } else if (edits.languages?.from === "") {
      // Languages that were only just added aren't worth saving.
      change("languages", "");
      for (const l of ALL_LANGUAGES) for (const key of parts(l)) if (edits[key]?.from === "") change(key, "");
    }
  };

  const mark = (...keys: Field[]) => (keys.some((key) => edits[key]) ? " ●" : "");
  const missing = ALL_LANGUAGES.filter((l) => !languages.includes(l));
  const shownField = languageField(codePart, codeLanguage);

  return (
    <div className="flex flex-col gap-3 @4xl:min-h-0 @4xl:flex-1">
      <AutoRefresh active={judging} />

      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
        <BackToBank />
        <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight">
          <span className="mr-2 text-sm font-normal tabular-nums text-zinc-500">#{data.id}</span>
          {values.title}
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span id="readiness" className={`rounded-full px-2 py-0.5 font-medium ${toneClass[status.tone]}`}>
            {status.text}
          </span>
          {data.cases.length === 0 && <span className={`rounded-full px-2 py-0.5 ${toneClass.warn}`}>沒有測資</span>}
          {unanswered > 0 && <span className={`rounded-full px-2 py-0.5 ${toneClass.warn}`}>{unanswered} 筆沒有答案</span>}
          {live > 0 && (
            <span className={`rounded-full px-2 py-0.5 ${toneClass.warn}`}>{live} 份進行中的作業在用，儲存後立即生效</span>
          )}
        </div>
        <p role="status" className="min-w-0 text-xs">
          {result && !result.ok ? (
            <Flash of={result} tone="error" as="span" small>
              {result.error}
            </Flash>
          ) : dirty ? (
            <span className="text-warning">
              尚未儲存：{changed.map((key) => fieldLabels[key]).join("、")}
            </span>
          ) : result?.ok && result.checkError ? (
            <Flash of={result} tone="error" as="span" small>
              {result.checkError}
            </Flash>
          ) : result?.ok ? (
            <Flash of={result} tone="success" as="span" small>
              已儲存
            </Flash>
          ) : null}
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <ThemeToggle className="mr-1" />
          <button
            type="button"
            aria-pressed={studentView}
            onClick={() => setStudentView(!studentView)}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
          >
            {studentView ? "返回編輯" : "學生視角"}
          </button>
          <button
            type="button"
            onClick={() => save(false)}
            disabled={saving || !dirty}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-900"
          >
            儲存
          </button>
          <button
            type="button"
            onClick={() => save(true)}
            disabled={saving || !hasReference}
            title={hasReference ? undefined : "先寫參考解"}
            className={primaryButtonClass}
          >
            {saving ? "處理中…" : dirty ? "儲存並驗證" : "執行驗證"}
          </button>
        </div>
      </header>

      {studentView && <StudentView data={data} values={values} />}

      {/* Hidden rather than unmounted, so switching keeps cursors, undo and half-typed test cases. */}
      <div hidden={studentView} className={studentView ? undefined : "flex flex-col @4xl:min-h-0 @4xl:flex-1"}>
        {/* Two handles, as on the student's page: the problem beside the code, the code above the check. */}
        <Split
          direction="row"
          storageKey="oj:split:workbench"
          defaultSize={50}
          min={25}
          max={75}
          label="調整題目與程式碼的寬度"
          stackedGap="gap-3"
          className="@4xl:min-h-0 @4xl:flex-1"
          first={
            <section aria-label="題目" id="problem-pane" className={paneClass}>
              <PaneTabs
                label="題目"
                active={left}
                onSelect={setLeft}
                tabs={[
                  { id: "statement", label: `敘述${mark("title", "description")}` },
                  { id: "cases", label: `測資 ${data.cases.length}` },
                  { id: "settings", label: `設定${mark("timeLimitMs", "memoryLimitMb")}` },
                ]}
              />
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <div hidden={left !== "statement"} className={left === "statement" ? "flex h-full flex-col gap-2" : undefined}>
                  <input
                    aria-label="題目名稱"
                    value={values.title}
                    maxLength={TITLE_MAX}
                    onChange={(e) => change("title", e.target.value)}
                    className={fieldClass}
                  />
                  <div className="flex items-center justify-between text-xs text-zinc-500">
                    <span>Markdown；數學式用 $…$。範例測資和函式簽名會自動顯示，不必寫在這裡。</span>
                    <button type="button" onClick={() => setPreview(!preview)} className={`ml-2 shrink-0 ${linkButtonClass}`}>
                      {preview ? "編輯" : "預覽"}
                    </button>
                  </div>
                  {preview ? (
                    <div className="min-h-0 flex-1 overflow-y-auto">
                      <Markdown>{values.description}</Markdown>
                    </div>
                  ) : (
                    <textarea
                      aria-label="題目敘述"
                      value={values.description}
                      maxLength={DESCRIPTION_MAX}
                      onChange={(e) => change("description", e.target.value)}
                      className={`min-h-80 flex-1 resize-none font-mono ${fieldClass}`}
                    />
                  )}
                </div>

                <div hidden={left !== "cases"}>
                  <CasesPanel problemId={data.id} cases={data.cases} />
                </div>

                <div hidden={left !== "settings"} className={left === "settings" ? "flex flex-col gap-5" : undefined}>
                  <div className="grid grid-cols-2 gap-3">
                    {(
                      [
                        ["timeLimitMs", "時間限制（ms）", TIME_LIMIT_MS],
                        ["memoryLimitMb", "記憶體限制（MB）", MEMORY_LIMIT_MB],
                      ] as const
                    ).map(([key, label, range]) => (
                      <label key={key} className="flex flex-col gap-1.5 text-sm">
                        {label}
                        <input
                          value={values[key]}
                          inputMode="numeric"
                          onChange={(e) => change(key, e.target.value)}
                          className={`tabular-nums ${fieldClass}`}
                        />
                        <span className="text-xs text-zinc-500">
                          {range.min}–{range.max}
                        </span>
                      </label>
                    ))}
                  </div>
                  <div className="flex flex-col gap-1 text-sm">
                    <h3 className="font-medium">使用這題的作業</h3>
                    {data.usages.length === 0 ? (
                      <p className="text-zinc-500">沒有。</p>
                    ) : (
                      <ul className="list-inside list-disc text-zinc-600 dark:text-zinc-300">
                        {data.usages.map((u) => (
                          <li key={u.id}>
                            {u.course}「{u.title}」{u.status === "open" && "（進行中）"}
                          </li>
                        ))}
                      </ul>
                    )}
                    <Link href={`/problems/${data.id}`} className="mt-1 self-start underline underline-offset-4">
                      開啟題目頁（可練習提交）
                    </Link>
                  </div>
                  <div className="flex flex-col gap-1 border-t border-zinc-200 pt-4 text-sm dark:border-zinc-800">
                    {/* One line saying what deleting takes, then the button: no heading repeating it. */}
                    {!teacher && data.submissionCount > 0 ? (
                      <p className="text-zinc-500">刪除題目：已有 {data.submissionCount} 筆學生提交，只有老師可以刪除。</p>
                    ) : !teacher && data.usages.length > 0 ? (
                      <p className="text-zinc-500">刪除題目：需先從上面的作業中移除才能刪除。</p>
                    ) : (
                      <div className="flex flex-col items-start gap-1">
                        <p className="text-zinc-500">
                          {data.usages.length > 0 || data.submissionCount > 0
                            ? "連同使用它的作業關聯與學生提交一併刪除，無法復原。"
                            : "刪除後無法復原。"}
                        </p>
                        <PurgeButton
                          action={deleteProblem.bind(null, data.id)}
                          label="刪除題目"
                          title={`刪除 #${data.id}「${data.fields.title}」？`}
                          consequences={[
                            ...(data.usages.length > 0
                              ? [`從 ${data.usages.length} 份作業／考試移除：${data.usages.map((u) => `${u.course}「${u.title}」`).join("、")}（各作業總分會變）`]
                              : []),
                            ...(data.submissionCount > 0 ? [`${data.submissionCount} 筆學生提交紀錄與成績`] : []),
                            `題目本身、${data.cases.length} 筆測資、程式碼與驗證紀錄`,
                          ]}
                          confirmName={data.submissionCount > 0 || data.usages.length > 0 ? `#${data.id}` : undefined}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          }
          second={
            <Split
              direction="column"
              storageKey="oj:split:workbench-check"
              defaultSize={60}
              min={25}
              max={85}
              label="調整程式碼與驗證結果的高度"
              stackedGap="gap-3"
              className="@4xl:min-h-0 @4xl:flex-1"
              first={
                <section aria-label="程式碼" id="code-pane" className={paneClass}>
                  <div className="flex flex-wrap items-center gap-2 px-3 pt-2 text-xs">
                    <label className="flex items-center gap-2 text-zinc-500">
                      題型
                      <Select size="sm" options={MODE_OPTIONS} value={mode} onValueChange={switchMode} />
                    </label>
                    {mode === "program" ? (
                      <span className="text-zinc-500">參考解用 {getLanguage(DEFAULT_LANGUAGE).label}</span>
                    ) : (
                      <div role="group" aria-label="函式題語言" className="flex flex-wrap items-center gap-1">
                        {languages.map((l) => (
                          <span
                            key={l}
                            className={
                              "inline-flex items-center rounded-md border " +
                              (l === codeLanguage
                                ? "border-zinc-900 dark:border-zinc-100"
                                : "border-zinc-300 text-zinc-500 dark:border-zinc-700")
                            }
                          >
                            <button
                              type="button"
                              aria-pressed={l === codeLanguage}
                              onClick={() => setCodeLanguage(l)}
                              className="px-2 py-1 font-medium"
                            >
                              {getLanguage(l).label}
                              {mark(...parts(l))}
                            </button>
                            {languages.length > 1 && (
                              <button
                                type="button"
                                aria-label={`移除 ${getLanguage(l).label}`}
                                title="移除這個語言（儲存後刪除它的程式碼）"
                                onClick={() => removeLanguage(l)}
                                className="border-l border-inherit px-1.5 py-1 text-zinc-400 hover:text-danger"
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))}
                        {missing.length > 0 && (
                          <Select
                            size="sm"
                            aria-label="新增語言"
                            placeholder="＋ 語言"
                            value=""
                            options={missing.map((l) => ({ value: l, label: getLanguage(l).label }))}
                            onValueChange={(l) => {
                              if (l) addLanguage(l);
                            }}
                          />
                        )}
                      </div>
                    )}
                  </div>
                  {mode === "program" ? (
                    <PaneTabs
                      label="程式碼"
                      active={programTab}
                      onSelect={setProgramTab}
                      tabs={[
                        { id: "template", label: "學生起始碼" },
                        { id: "referenceCode", label: fieldLabels.referenceCode + mark("referenceCode") },
                      ]}
                    />
                  ) : (
                    <PaneTabs
                      label="程式碼"
                      active={codePart}
                      onSelect={setCodePart}
                      tabs={(Object.keys(codeParts) as CodePart[]).map((part) => ({
                        id: part,
                        label: codeParts[part] + mark(languageField(part, codeLanguage)),
                      }))}
                    />
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs text-zinc-500">
                    <span>
                      {mode === "program"
                        ? programTab === "template"
                          ? "完整程式題：學生拿到系統預設範本（唯讀）。要給函式簽名，請把題型改成函式題。"
                          : codeHints.reference
                        : codePart === "driver"
                          ? `${codeHints.driver}${driverReach[codeLanguage]}要有一行 ${functionLanguages[codeLanguage].includeLine}。`
                          : codeHints[codePart]}
                      {mode === "function" && ` ${functionLanguages[codeLanguage].prelude}`}
                    </span>
                    {mode === "program" && programTab === "referenceCode" && !values.referenceCode && (
                      <button
                        type="button"
                        onClick={() => change("referenceCode", studentTemplate("program", null))}
                        className={linkButtonClass}
                      >
                        從學生起始碼開始寫
                      </button>
                    )}
                    {mode === "function" && codePart === "reference" && !values[shownField] && (
                      <button
                        type="button"
                        onClick={() => change(shownField, values[languageField("starter", codeLanguage)])}
                        className={linkButtonClass}
                      >
                        從學生起始碼開始寫
                      </button>
                    )}
                  </div>
                  <div className="h-80 overflow-hidden text-sm @4xl:h-auto @4xl:min-h-0 @4xl:flex-1">
                    {mode === "program" ? (
                      <>
                        <div hidden={programTab !== "template"} data-code="template" className="h-full">
                          <SourceEditor language={DEFAULT_LANGUAGE} value={studentTemplate("program", null)} readOnly onChange={() => {}} />
                        </div>
                        <div hidden={programTab !== "referenceCode"} data-code="referenceCode" className="h-full">
                          <SourceEditor
                            language={DEFAULT_LANGUAGE}
                            value={values.referenceCode}
                            onChange={(value) => change("referenceCode", value)}
                          />
                        </div>
                      </>
                    ) : (
                      // One editor per language and part, hidden rather than unmounted: each keeps its cursor and undo.
                      languages.flatMap((l) =>
                        (Object.keys(codeParts) as CodePart[]).map((part) => {
                          const key = languageField(part, l);
                          return (
                            <div key={key} hidden={key !== shownField} data-code={key} className="h-full">
                              <SourceEditor language={l} value={values[key]} onChange={(value) => change(key, value)} />
                            </div>
                          );
                        }),
                      )
                    )}
                  </div>
                </section>
              }
              second={
                <section aria-label="驗證結果" id="check-pane" className={paneClass}>
                  {data.checks.length > 1 && shownCheck.language ? (
                    <PaneTabs
                      label="參考解驗證結果"
                      active={shownCheck.language}
                      onSelect={setCheckLanguage}
                      tabs={data.checks.flatMap((c) =>
                        c.language
                          ? [{ id: c.language, label: `${getLanguage(c.language).label} ${checkMark(c.check, data.cases.length)}` }]
                          : [],
                      )}
                    />
                  ) : (
                    <h3 className="shrink-0 border-b border-zinc-200 px-3 py-2 text-sm font-medium dark:border-zinc-800">
                      參考解驗證結果{shownCheck.language && mode === "function" ? `（${getLanguage(shownCheck.language).label}）` : ""}
                    </h3>
                  )}
                  <div aria-live="polite" className="min-h-0 flex-1 overflow-y-auto">
                    <CheckPanel key={shownCheck.language ?? ""} problemId={data.id} check={shownCheck.check} />
                  </div>
                </section>
              }
            />
          }
        />
      </div>
    </div>
  );
}

/** A check at a glance, for its tab. */
function checkMark(check: Check | null, cases: number): string {
  const r = checkReadiness(check, cases, false);
  return r.tone === "ok" ? "✓" : r.tone === "busy" ? "…" : "!";
}

/** What students get, with the unsaved edits. */
function StudentView({ data, values }: { data: Data; values: Fields }) {
  const mode = values.mode as ProblemMode;
  const languages = mode === "function" ? parseLanguages(values.languages) : [];
  const [picked, setPicked] = useState<LanguageId>(languages[0] ?? DEFAULT_LANGUAGE);
  const shown = languages.includes(picked) ? picked : (languages[0] ?? DEFAULT_LANGUAGE);
  return (
    <div id="student-view" className="flex flex-col @4xl:min-h-0 @4xl:flex-1">
      {/* The editing view's width, so switching to this keeps the columns where they were. */}
      <Split
        direction="row"
        storageKey="oj:split:workbench"
        defaultSize={50}
        min={25}
        max={75}
        label="調整題目與程式碼的寬度"
        stackedGap="gap-6"
        className="@4xl:min-h-0 @4xl:flex-1"
        first={
          <article className="flex min-w-0 flex-col gap-6 @4xl:h-full @4xl:overflow-y-auto @4xl:pr-3">
            <ProblemStatement
              problem={{
                id: data.id,
                title: values.title,
                description: values.description,
                timeLimitMs: values.timeLimitMs,
                memoryLimitMb: values.memoryLimitMb,
                mode,
                starters: languages.map((l) => ({ language: l, code: values[languageField("starter", l)] })),
                samples: data.samples,
              }}
            />
          </article>
        }
        second={
          <div className="flex min-w-0 flex-col gap-2 @4xl:min-h-0 @4xl:flex-1">
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <p>學生第一次打開編輯器時看到的內容（含尚未儲存的修改）</p>
              {languages.length > 1 && (
                <Select
                  size="sm"
                  aria-label="語言"
                  value={shown}
                  options={languages.map((l) => ({ value: l, label: getLanguage(l).label }))}
                  onValueChange={setPicked}
                />
              )}
            </div>
            <div className="h-80 overflow-hidden rounded-lg border border-zinc-300 text-sm @4xl:h-auto @4xl:min-h-0 @4xl:flex-1 dark:border-zinc-700">
              <SourceEditor
                key={shown}
                language={shown}
                value={studentTemplate(mode, mode === "function" ? values[languageField("starter", shown)] : null, shown)}
                readOnly
                onChange={() => {}}
              />
            </div>
          </div>
        }
      />
    </div>
  );
}
