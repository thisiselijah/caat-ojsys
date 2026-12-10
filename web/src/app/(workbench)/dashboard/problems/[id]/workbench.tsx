"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState, useTransition } from "react";
import { AutoRefresh } from "@/app/(app)/submissions/auto-refresh";
import type { ProblemMode } from "@/db/schema";
import { DeleteButton } from "@/components/delete-button";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import { Markdown } from "@/components/markdown";
import { ThemeToggle } from "@/components/theme-toggle";
import { ProblemStatement } from "@/components/problem-statement";
import { Select } from "@/components/select";
import { getLanguage, DEFAULT_LANGUAGE } from "@/lib/languages";
import { DRIVER_EXAMPLE, STARTER_EXAMPLE, studentTemplate } from "@/lib/problem-templates";
import { isFinal } from "@/lib/verdicts";
import { deleteProblem } from "@/app/dashboard/problems/actions";
import { DESCRIPTION_MAX, MEMORY_LIMIT_MB, TIME_LIMIT_MS, TITLE_MAX } from "@/app/dashboard/problems/constants";
import { saveWorkbench, type SaveResult } from "./actions";
import { CasesPanel } from "./cases-panel";
import { CheckPanel } from "./check-panel";
import type { Workbench as Data } from "./data";
import { fieldLabels, type Field, type Fields } from "./fields";
import { BackToBank, linkButtonClass, PaneTabs } from "./ui";
import { useEdits } from "./use-edits";
import { useUnsavedWarning } from "./use-unsaved-warning";

const SourceEditor = dynamic(() => import("@/components/source-editor").then((m) => m.SourceEditor), {
  ssr: false,
  loading: () => <p className="p-3 text-sm text-zinc-500">載入編輯器…</p>,
});

type LeftTab = "statement" | "cases" | "settings";
type CodeTab = "starterCode" | "driverCode" | "referenceCode";

const MODE_OPTIONS = [
  { value: "program", label: "完整程式（學生寫 main）" },
  { value: "function", label: "函式題（學生只寫函式）" },
] as const;

const codeHints: Record<CodeTab, string> = {
  starterCode: "學生編輯器一開始的內容，也會以「函式簽名」顯示在題目頁。已經有草稿的學生要按「還原範本」才會換成新版。",
  driverCode: "學生看不到原始碼。讀入測資、呼叫學生的函式、印出答案。但它和學生程式編譯成同一個程式，裡面的常數（字串、數字）學生仍有辦法取得，所以不要放答案。",
  referenceCode: "學生看不到。按「儲存並驗證」就會用它跑所有測資。",
};

const paneClass =
  "flex min-w-0 flex-col overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800 lg:h-full lg:min-h-0";

function readiness({ cases, check }: Data, dirty: boolean): { text: string; tone: "ok" | "warn" | "busy" } {
  if (check && !isFinal(check.verdict)) return { text: "驗證中", tone: "busy" };
  if (!check) return { text: "未驗證", tone: "warn" };
  if (check.stale || dirty) return { text: "需要重新驗證", tone: "warn" };
  if (check.verdict === "CE") return { text: "驗證失敗：無法編譯", tone: "warn" };
  if (check.verdict !== "AC") return { text: `驗證失敗：${check.verdict}`, tone: "warn" };
  if (check.score !== 100 || cases.length === 0) return { text: "等待確認答案", tone: "warn" };
  return { text: "已驗證", tone: "ok" };
}

const toneClass = {
  ok: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  warn: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  busy: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
};

export function Workbench({ data }: { data: Data }) {
  const { edits, values, change, markSaved } = useEdits(data.fields);
  const [studentView, setStudentView] = useState(false);
  const [left, setLeft] = useState<LeftTab>("statement");
  const [preview, setPreview] = useState(false);
  const [codeTab, setCodeTab] = useState<CodeTab>("referenceCode");
  const [result, setResult] = useState<SaveResult>();
  const [saving, startSave] = useTransition();

  const mode = values.mode as ProblemMode;
  const changed = Object.keys(edits) as Field[];
  const dirty = changed.length > 0;
  useUnsavedWarning(dirty);
  // Title and statement don't affect judging.
  const status = readiness(data, changed.some((key) => key !== "title" && key !== "description"));
  const judging = data.check !== null && !isFinal(data.check.verdict);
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

  const switchMode = (next: ProblemMode) => {
    change("mode", next);
    if (next === "function") {
      if (!values.starterCode) change("starterCode", STARTER_EXAMPLE);
      if (!values.driverCode) change("driverCode", DRIVER_EXAMPLE);
      setCodeTab("starterCode");
    } else {
      // Examples that were only just filled in aren't worth saving.
      for (const key of ["starterCode", "driverCode"] as const) {
        if (edits[key]?.from === "") change(key, "");
      }
      setCodeTab("referenceCode");
    }
  };

  const codeTabs: CodeTab[] =
    mode === "function" ? ["starterCode", "driverCode", "referenceCode"] : ["starterCode", "referenceCode"];
  const shownCode = codeTabs.includes(codeTab) ? codeTab : "referenceCode";
  const mark = (...keys: Field[]) => (keys.some((key) => edits[key]) ? " ●" : "");

  return (
    <div className="flex flex-col gap-3 lg:min-h-0 lg:flex-1">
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
            <span className={messageClass("error")}>{result.error}</span>
          ) : dirty ? (
            <span className="text-amber-600 dark:text-amber-400">
              尚未儲存：{changed.map((key) => fieldLabels[key]).join("、")}
            </span>
          ) : result?.ok && result.checkError ? (
            <span className={messageClass("error")}>{result.checkError}</span>
          ) : result?.ok ? (
            <span className={messageClass("success")}>已儲存</span>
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
            disabled={saving || !values.referenceCode.trim()}
            title={values.referenceCode.trim() ? undefined : "先寫參考解"}
            className={primaryButtonClass}
          >
            {saving ? "處理中…" : dirty ? "儲存並驗證" : "執行驗證"}
          </button>
        </div>
      </header>

      {studentView && <StudentView data={data} values={values} />}

      {/* Hidden rather than unmounted, so switching keeps cursors, undo and half-typed test cases. */}
      <div
        hidden={studentView}
        className={
          studentView ? undefined : "grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)]"
        }
      >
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
                <h3 className="font-medium">刪除題目</h3>
                {data.submissionCount > 0 ? (
                  <p className="text-zinc-500">已有 {data.submissionCount} 筆提交，不能刪除。</p>
                ) : data.usages.length > 0 ? (
                  <p className="text-zinc-500">需先從上面的作業中移除才能刪除。</p>
                ) : (
                  <DeleteButton
                    action={deleteProblem.bind(null, data.id)}
                    label="刪除題目"
                    confirmText={`刪除 #${data.id}「${data.fields.title}」及其 ${data.cases.length} 筆測資？`}
                  />
                )}
              </div>
            </div>
          </div>
        </section>

        <div className="grid min-w-0 gap-3 lg:h-full lg:min-h-0 lg:grid-rows-[minmax(0,3fr)_minmax(0,2fr)]">
          <section aria-label="程式碼" id="code-pane" className={paneClass}>
            <div className="flex flex-wrap items-center gap-2 px-3 pt-2 text-xs">
              <label className="flex items-center gap-2 text-zinc-500">
                題型
                <Select size="sm" options={MODE_OPTIONS} value={mode} onValueChange={switchMode} />
              </label>
              <span className="text-zinc-500">{getLanguage(DEFAULT_LANGUAGE).label}</span>
            </div>
            <PaneTabs
              label="程式碼"
              active={shownCode}
              onSelect={setCodeTab}
              tabs={codeTabs.map((id) => ({ id, label: fieldLabels[id] + mark(id) }))}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs text-zinc-500">
              <span>
                {shownCode === "starterCode" && mode === "program"
                  ? "完整程式題：學生拿到系統預設範本（唯讀）。要給函式簽名，請把題型改成函式題。"
                  : codeHints[shownCode]}
                {mode === "function" && " 已自動引入 bits/stdc++.h 與 namespace std。"}
              </span>
              {shownCode === "referenceCode" && !values.referenceCode && (
                <button
                  type="button"
                  onClick={() => change("referenceCode", studentTemplate(mode, values.starterCode))}
                  className={linkButtonClass}
                >
                  從學生起始碼開始寫
                </button>
              )}
            </div>
            <div className="h-80 overflow-hidden text-sm lg:h-auto lg:min-h-0 lg:flex-1">
              {codeTabs.map((key) => {
                const fixed = key === "starterCode" && mode === "program";
                return (
                  // Keyed by mode as well: the read-only default and the real starter are different documents.
                  <div key={`${mode}:${key}`} hidden={key !== shownCode} data-code={key} className="h-full">
                    <SourceEditor
                      language={DEFAULT_LANGUAGE}
                      value={fixed ? studentTemplate("program", null) : values[key]}
                      readOnly={fixed}
                      onChange={(value) => {
                        if (!fixed) change(key, value);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </section>

          <section aria-label="驗證結果" id="check-pane" className={paneClass}>
            <h3 className="shrink-0 border-b border-zinc-200 px-3 py-2 text-sm font-medium dark:border-zinc-800">
              參考解驗證結果
            </h3>
            <div aria-live="polite" className="min-h-0 flex-1 overflow-y-auto">
              <CheckPanel problemId={data.id} check={data.check} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/** What students get, with the unsaved edits. */
function StudentView({ data, values }: { data: Data; values: Fields }) {
  const mode = values.mode as ProblemMode;
  return (
    <div id="student-view" className="grid gap-6 lg:min-h-0 lg:flex-1 lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)]">
      <article className="flex min-w-0 flex-col gap-6 lg:overflow-y-auto lg:pr-3">
        <ProblemStatement
          problem={{
            id: data.id,
            title: values.title,
            description: values.description,
            timeLimitMs: values.timeLimitMs,
            memoryLimitMb: values.memoryLimitMb,
            mode,
            starterCode: values.starterCode,
            samples: data.samples,
          }}
        />
      </article>
      <div className="flex min-w-0 flex-col gap-2 lg:min-h-0">
        <p className="text-xs text-zinc-500">學生第一次打開編輯器時看到的內容（含尚未儲存的修改）</p>
        <div className="h-80 overflow-hidden rounded-lg border border-zinc-300 text-sm lg:h-auto lg:min-h-0 lg:flex-1 dark:border-zinc-700">
          <SourceEditor
            language={DEFAULT_LANGUAGE}
            value={studentTemplate(mode, values.starterCode)}
            readOnly
            onChange={() => {}}
          />
        </div>
      </div>
    </div>
  );
}
