"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { SourceEditor } from "@/components/source-editor";
import type { Verdict } from "@/db/schema";
import type { AssignmentStatus } from "@/lib/assignments";
import { isFinal, verdictInfo } from "@/lib/verdicts";
import { submitSolution } from "./actions";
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

type Target = { assignmentId: number; label: string; status: AssignmentStatus };
type RecentSubmission = {
  id: number;
  verdict: Verdict;
  score: number | null;
  timeMs: number | null;
  memoryKb: number | null;
  assignmentTitle: string | null;
  createdAt: string;
};

const PRACTICE = "practice";

async function fetchRecent(problemId: number): Promise<RecentSubmission[] | null> {
  try {
    const res = await fetch(`/api/submissions?problemId=${problemId}`, { cache: "no-store" });
    return res.ok ? await res.json() : null;
  } catch {
    return null; // offline for a moment: keep showing what we have
  }
}
const statusNote: Record<AssignmentStatus, string> = { open: "", upcoming: "（未開始）", ended: "（已截止）" };
const timeFormat = new Intl.DateTimeFormat("zh-TW", { timeStyle: "medium", hourCycle: "h23", timeZone: "Asia/Taipei" });

/**
 * Code editor + submit for one problem. Client-only (loaded with ssr: false),
 * so it may read localStorage up front.
 *
 * `targets` are the assignments the student can submit to (only open ones
 * are selectable); `practice` lets staff submit without an assignment.
 */
export function EditorPanel({
  problemId,
  targets,
  practice,
  defaultAssignmentId,
}: {
  problemId: number;
  targets: Target[];
  practice: boolean;
  defaultAssignmentId: number | null;
}) {
  const [lang, setLang] = useState<LanguageId>(() => {
    const saved = load(LANG_KEY);
    return isLanguageId(saved) ? saved : DEFAULT_LANGUAGE;
  });
  const [code, setCode] = useState(() => loadDraft(problemId, lang));
  const [confirmReset, setConfirmReset] = useState(false);
  const bytes = utf8.encode(code).length;
  const lines = code.split("\n").length;
  const tooLarge = bytes > MAX_SOURCE_BYTES;

  // Submit target: the assignment from the URL if it's open, else the first open one, else practice.
  const openTargets = targets.filter((t) => t.status === "open");
  const [target, setTarget] = useState<string>(() => {
    const preferred = openTargets.find((t) => t.assignmentId === defaultAssignmentId) ?? openTargets[0];
    return preferred ? String(preferred.assignmentId) : practice ? PRACTICE : "";
  });
  const [submitting, startSubmit] = useTransition();
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Recent submissions for this problem: loaded on mount and after each submit
  // (`reload` bumps), then polled every 1.5 s while any is still being judged.
  const [recent, setRecent] = useState<RecentSubmission[] | null>(null);
  const [reload, setReload] = useState(0);
  const judging = recent?.some((s) => !isFinal(s.verdict)) ?? false;
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetchRecent(problemId).then((data) => {
        if (!cancelled && data) setRecent(data);
      });
    void load();
    const timer = judging ? setInterval(load, 1500) : undefined;
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [problemId, judging, reload]);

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

  const submit = () =>
    startSubmit(async () => {
      const result = await submitSolution({
        problemId,
        assignmentId: target === PRACTICE ? null : Number(target),
        language: lang,
        code,
      });
      if (!result.ok) {
        setSubmitError(result.error);
        return;
      }
      setSubmitError(null);
      setReload((n) => n + 1);
    });

  const noTarget = target === "";
  const disabledReason = tooLarge
    ? `超過 ${MAX_SOURCE_BYTES / 1024} KB 上限`
    : noTarget
      ? targets.length === 0
        ? "這題不在你可以提交的作業中"
        : "作業不在開放期間"
      : null;

  return (
    <div className="flex flex-col gap-2 @4xl:h-full @4xl:min-h-0">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-zinc-500">語言</span>
          {languages.length > 1 ? (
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
          ) : (
            <span className="font-medium">{getLanguage(lang).label}</span>
          )}
        </label>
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

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-zinc-500">
        <span className="tabular-nums">
          {lines} 行 · {(bytes / 1024).toFixed(1)} KB
        </span>
        <span>草稿自動儲存在這個瀏覽器</span>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {(targets.length > 0 || practice) && (
            <label className="flex items-center gap-1.5">
              提交到
              <select
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="max-w-56 rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              >
                {noTarget && <option value="">—</option>}
                {targets.map((t) => (
                  <option key={t.assignmentId} value={t.assignmentId} disabled={t.status !== "open"}>
                    {t.label}
                    {statusNote[t.status]}
                  </option>
                ))}
                {practice && <option value={PRACTICE}>練習（不計分）</option>}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={submit}
            disabled={submitting || disabledReason !== null}
            title={disabledReason ?? undefined}
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            {submitting ? "提交中…" : "提交"}
          </button>
        </span>
        {(submitError ?? disabledReason) && (
          <p role="alert" className="w-full text-right text-red-600 dark:text-red-400">
            {submitError ?? disabledReason}
          </p>
        )}
      </div>

      <section aria-label="提交紀錄" className="flex h-44 shrink-0 flex-col rounded-lg border border-zinc-200 dark:border-zinc-800">
        <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-1.5 text-xs dark:border-zinc-800">
          <span className="font-medium">提交紀錄</span>
          {judging && <span className="text-sky-600 dark:text-sky-400">評測中，自動更新…</span>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto text-xs">
          {recent === null ? (
            <p className="px-3 py-2 text-zinc-500">載入中…</p>
          ) : recent.length === 0 ? (
            <p className="px-3 py-2 text-zinc-500">還沒有提交。</p>
          ) : (
            <table className="w-full">
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                {recent.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-1.5">
                      <Link href={`/submissions/${s.id}`} className="tabular-nums text-zinc-500 hover:underline">
                        #{s.id}
                      </Link>
                    </td>
                    <td className="py-1.5">
                      <span className={`rounded px-1.5 py-0.5 font-medium ${verdictInfo[s.verdict].className}`}>
                        {isFinal(s.verdict) ? `${s.verdict} ${verdictInfo[s.verdict].label}` : verdictInfo[s.verdict].label}
                      </span>
                    </td>
                    <td className="py-1.5 tabular-nums">{s.score !== null ? `${s.score} 分` : ""}</td>
                    <td className="py-1.5 tabular-nums text-zinc-500">
                      {s.timeMs !== null && `${s.timeMs} ms`}
                      {s.memoryKb !== null && ` · ${(s.memoryKb / 1024).toFixed(1)} MB`}
                    </td>
                    <td className="max-w-28 truncate py-1.5 text-zinc-500">{s.assignmentTitle ?? "練習"}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-zinc-400">
                      {timeFormat.format(new Date(s.createdAt))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
