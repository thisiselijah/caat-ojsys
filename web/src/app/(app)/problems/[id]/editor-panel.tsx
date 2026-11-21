"use client";

import { useState } from "react";
import { SourceEditor } from "@/components/source-editor";
import {
  DEFAULT_LANGUAGE,
  MAX_SOURCE_BYTES,
  getLanguage,
  isLanguageId,
  languages,
  type LanguageId,
} from "@/lib/languages";

// Drafts live in this browser only (per problem and language), so a refresh
// or switching languages doesn't lose work. Storage can be unavailable
// (private mode, blocked site data), so every access is guarded.
const LANG_KEY = "oj:lang";
const draftKey = (problemId: number, lang: LanguageId) => `oj:draft:${problemId}:${lang}`;

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not fatal: the draft just won't survive a reload.
  }
}

function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {}
}

const loadDraft = (problemId: number, lang: LanguageId) =>
  load(draftKey(problemId, lang)) ?? getLanguage(lang).template;

const utf8 = new TextEncoder();

/** Code editor for one problem. Client-only (loaded with ssr: false), so it may read localStorage up front. */
export function EditorPanel({ problemId }: { problemId: number }) {
  const [lang, setLang] = useState<LanguageId>(() => {
    const saved = load(LANG_KEY);
    return isLanguageId(saved) ? saved : DEFAULT_LANGUAGE;
  });
  const [code, setCode] = useState(() => loadDraft(problemId, lang));
  const [confirmReset, setConfirmReset] = useState(false);
  const bytes = utf8.encode(code).length;
  const lines = code.split("\n").length;
  const tooLarge = bytes > MAX_SOURCE_BYTES;

  const switchLanguage = (next: LanguageId) => {
    setLang(next);
    setCode(loadDraft(problemId, next));
    setConfirmReset(false);
    save(LANG_KEY, next);
  };

  const resetToTemplate = () => {
    remove(draftKey(problemId, lang));
    setCode(getLanguage(lang).template);
    setConfirmReset(false);
  };

  return (
    <div className="flex flex-col gap-2 @4xl:h-full @4xl:min-h-0">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-zinc-500">語言</span>
          <select
            value={lang}
            onChange={(e) => isLanguageId(e.target.value) && switchLanguage(e.target.value)}
            className="rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
          >
            {languages.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        {lang === "java" && <span className="text-xs text-zinc-500">類別名稱需為 Main</span>}
        <span className="ml-auto flex items-center gap-3 text-xs text-zinc-500">
          {confirmReset ? (
            <>
              <span>清除草稿並還原範本？</span>
              <button type="button" onClick={resetToTemplate} className="font-medium text-red-600 hover:underline dark:text-red-400">
                確定
              </button>
              <button type="button" onClick={() => setConfirmReset(false)} className="hover:underline">
                取消
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmReset(true)} className="hover:underline">
              還原範本
            </button>
          )}
        </span>
      </div>

      {/* Fixed height when stacked; fills the right pane in two-pane mode. */}
      <div className="h-[420px] overflow-hidden rounded-lg border border-zinc-300 text-sm @4xl:h-auto @4xl:min-h-0 @4xl:flex-1 dark:border-zinc-700">
        <SourceEditor
          language={lang}
          value={code}
          onChange={(value) => {
            setCode(value);
            save(draftKey(problemId, lang), value);
          }}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
        <span className="tabular-nums">
          {lines} 行 · {(bytes / 1024).toFixed(1)} KB
        </span>
        {tooLarge && (
          <span role="alert" className="text-red-600 dark:text-red-400">
            超過 {MAX_SOURCE_BYTES / 1024} KB 上限
          </span>
        )}
        <span>草稿會自動儲存在這個瀏覽器。</span>
        <button
          type="button"
          disabled
          title="評測功能尚未開放"
          className="ml-auto rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
        >
          提交（尚未開放）
        </button>
      </div>
    </div>
  );
}
