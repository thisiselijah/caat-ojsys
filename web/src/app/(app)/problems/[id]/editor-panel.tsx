"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { Select, type SelectOption } from "@/components/select";
import { Split } from "@/components/split";
import { SourceEditor } from "@/components/source-editor";
import type { ProblemMode, ScoringMode } from "@/db/schema";
import type { AssignmentStatus } from "@/lib/assignments";
import type { TestResult } from "@/lib/test-run";
import { LEGACY_DRAFT_PREFIX, draftKey } from "@/lib/draft-key";
import { casesLabel, pointsLabel } from "@/lib/scoring";
import { formatRef } from "@/lib/submission-ref";
import { isFinal, SUBMIT_COOLDOWN_SECONDS, verdictInfo, verdictText, type ShownVerdict } from "@/lib/verdicts";
import { submitSolution } from "./actions";
import { TestPanel, type TestState } from "./test-panel";
import {
  DEFAULT_LANGUAGE,
  MAX_SOURCE_BYTES,
  getLanguage,
  languageNames,
  type LanguageId,
} from "@/lib/languages";

// Drafts live in this browser only (per account, problem, kind of problem and language:
// src/lib/draft-key.ts), so a refresh or switching languages doesn't lose work. Storage
// can be unavailable (private mode, blocked site data), so every access is guarded.
const LANG_KEY = "oj:lang";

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

/** Drafts saved before they were per account could be anyone's: drop them. */
function removeLegacyDrafts() {
  try {
    const legacy: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(LEGACY_DRAFT_PREFIX)) legacy.push(key);
    }
    for (const key of legacy) localStorage.removeItem(key);
  } catch {}
}

const utf8 = new TextEncoder();

type Target = { assignmentId: number; label: string; status: AssignmentStatus; asStudent: boolean; languages: LanguageId[] };
type RecentSubmission = {
  ref: string;
  verdict: ShownVerdict;
  passed: number;
  total: number;
  maxPoints: number | null;
  scoring: ScoringMode | null;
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
async function runTest(body: { problemId: number; language: LanguageId; code: string }): Promise<TestState> {
  try {
    const res = await fetch("/api/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = (await res.json().catch(() => null)) as TestResult | { error: string } | null;
    if (!answer || "error" in answer) {
      return { status: "failed", message: answer?.error ?? "測試失敗，請稍後再試" };
    }
    return { status: "finished", result: answer, code: body.code };
  } catch {
    return { status: "failed", message: "連不上伺服器，請檢查網路後再試" };
  }
}

const statusNote: Record<AssignmentStatus, string> = { open: "", upcoming: "（未開始）", ended: "（已截止）" };
const timeFormat = new Intl.DateTimeFormat("zh-TW", { timeStyle: "medium", hourCycle: "h23", timeZone: "Asia/Taipei" });

/**
 * Code editor + test + submit for one problem. Client-only (loaded with ssr: false),
 * so it may read localStorage up front.
 *
 * `targets` are the assignments the user can submit to (only open ones
 * are selectable); `practice` lets staff submit without an assignment.
 */
export function EditorPanel({
  owner,
  problemId,
  mode,
  problemLanguages,
  starters,
  sampleCount,
  targets,
  practice,
  defaultAssignmentId,
}: {
  /** The logged-in account: drafts are kept per account. */
  owner: string;
  problemId: number;
  mode: ProblemMode;
  /** What the problem can be solved in (a function problem: those with a driver). */
  problemLanguages: LanguageId[];
  /** Function problems: what each language starts from. */
  starters: Partial<Record<LanguageId, string>>;
  sampleCount: number;
  targets: Target[];
  practice: boolean;
  defaultAssignmentId: number | null;
}) {
  // Submit target: the assignment from the URL if it's open, else the first open one they
  // take as a student, else practice (a TA's submission to their own course is on purpose).
  const openTargets = targets.filter((t) => t.status === "open");
  const [target, setTarget] = useState<string>(() => {
    const preferred =
      openTargets.find((t) => t.assignmentId === defaultAssignmentId) ??
      openTargets.find((t) => t.asStudent || !practice);
    return preferred ? String(preferred.assignmentId) : practice ? PRACTICE : "";
  });
  // The languages on offer: the problem's, within what the chosen assignment accepts.
  const languagesAt = (t: string) => {
    const accepted = targets.find((x) => String(x.assignmentId) === t)?.languages;
    return problemLanguages.filter((l) => !accepted || accepted.includes(l));
  };
  const offered = languagesAt(target);
  // The language last used if offered here, else C++ if it is, else the first.
  const pick = (choices: LanguageId[], current?: LanguageId): LanguageId => {
    const saved = current ?? load(LANG_KEY);
    return (
      choices.find((l) => l === saved) ??
      (choices.includes(DEFAULT_LANGUAGE) ? DEFAULT_LANGUAGE : (choices[0] ?? problemLanguages[0] ?? DEFAULT_LANGUAGE))
    );
  };
  const [lang, setLang] = useState<LanguageId>(() => pick(offered));
  // A function problem starts from its signature; a whole program from the language's template.
  const templateFor = (l: LanguageId) => (mode === "function" ? (starters[l] ?? "") : getLanguage(l).template);
  const keyOf = (l: LanguageId) => draftKey(owner, problemId, l, mode === "function");
  const [code, setCode] = useState(() => {
    removeLegacyDrafts();
    return load(keyOf(lang)) ?? templateFor(lang);
  });
  const [confirmReset, setConfirmReset] = useState(false);
  const bytes = utf8.encode(code).length;
  const lines = code.split("\n").length;
  const tooLarge = bytes > MAX_SOURCE_BYTES;
  // The assignment's languages and the problem's have nothing in common (a setup mistake).
  const noLanguage = offered.length === 0;
  const [submitting, startSubmit] = useTransition();
  // The outcome of the last submit, until the code or the target changes.
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);
  // The server refuses another graded submission this soon (SUBMIT_COOLDOWN_SECONDS): count it down.
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [cooldownUntil]);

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

  const [test, setTest] = useState<TestState>({ status: "idle" });
  const [panel, setPanel] = useState<"test" | "submissions">("submissions");
  const testing = test.status === "running";
  // Independent of where it may be submitted: testing works after the deadline, too.
  const cantTest =
    sampleCount === 0 ? "這題沒有範例測資" : tooLarge ? "程式碼太大" : code.trim() === "" ? "程式碼是空的" : null;

  const runSampleTest = async () => {
    setPanel("test");
    setTest({ status: "running" });
    setTest(await runTest({ problemId, language: lang, code }));
  };

  /** `remember`: the student chose it (not a switch forced by another assignment). */
  const switchLanguage = (next: LanguageId, remember = true) => {
    setOutcome(null);
    setLang(next);
    setCode(load(keyOf(next)) ?? templateFor(next));
    setConfirmReset(false);
    if (remember) save(LANG_KEY, next);
  };

  const resetToTemplate = () => {
    remove(keyOf(lang));
    setCode(templateFor(lang));
    setConfirmReset(false);
  };

  const submit = () =>
    startSubmit(async () => {
      const graded = target !== PRACTICE;
      let result: Awaited<ReturnType<typeof submitSolution>>;
      try {
        result = await submitSolution({ problemId, assignmentId: graded ? Number(target) : null, language: lang, code });
      } catch {
        // No answer (offline, server restarting): say so here rather than throw, which
        // would replace the whole page with the error page. It may have arrived: look.
        setOutcome({ ok: false, text: "連不上伺服器，不確定是否已送出：請看下方的提交紀錄，沒有的話再按一次提交。" });
        setPanel("submissions");
        setReload((n) => n + 1);
        return;
      }
      if (!result.ok) {
        setOutcome({ ok: false, text: result.error });
        return;
      }
      setOutcome({ ok: true, text: `已提交 ${formatRef(result.ref)}，Judge 完成後會顯示在下方。` });
      if (graded) {
        setNow(Date.now());
        setCooldownUntil(Date.now() + SUBMIT_COOLDOWN_SECONDS * 1000);
      }
      setPanel("submissions");
      setReload((n) => n + 1);
    });

  const noTarget = target === "";
  const targetOptions: SelectOption<string>[] = [
    ...(noTarget ? [{ value: "", label: "—" }] : []),
    ...targets.map((t) => ({
      value: String(t.assignmentId),
      label: t.label + statusNote[t.status],
      disabled: t.status !== "open",
    })),
    ...(practice ? [{ value: PRACTICE, label: "練習（不計分）" }] : []),
  ];
  const accepted = targets.find((t) => String(t.assignmentId) === target)?.languages ?? [];
  const disabledReason = noLanguage
    ? `這份作業開放 ${languageNames(accepted)}，這題只能用 ${languageNames(problemLanguages)}，請告知助教`
    : tooLarge
    ? `超過 ${MAX_SOURCE_BYTES / 1024} KB 上限`
    : noTarget
      ? targets.length === 0
        ? "這題不在你可以提交的作業中"
        : "作業不在開放期間"
      : code.trim() === ""
        ? "程式碼是空的"
        : null;
  // Why a button can't be pressed: shown under them (a tooltip alone misses touch and keyboard).
  const reasons = [cantTest && `不能測試：${cantTest}`, disabledReason && `不能提交：${disabledReason}`].filter(Boolean);
  // Same reason on both: say it once.
  const why = cantTest !== null && cantTest === disabledReason ? [`不能測試或提交：${cantTest}`] : reasons;

  return (
    <Split
      direction="column"
      storageKey="oj:split:editor"
      defaultSize={68}
      min={30}
      max={85}
      label="調整編輯器與提交區的高度"
      stackedGap="gap-2"
      className="@4xl:h-full"
      first={
        <div className="flex min-h-0 flex-col gap-2 @4xl:h-full">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2">
              <span className="text-zinc-500">語言</span>
              {offered.length > 1 ? (
                <Select
                  size="sm"
                  options={offered.map((l) => ({ value: l, label: getLanguage(l).label }))}
                  value={lang}
                  onValueChange={(next) => switchLanguage(next)}
                />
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

          {/* Fixed height when stacked; fills its pane when the panes are side by side. */}
          <div className="h-[420px] overflow-hidden rounded-lg border border-zinc-300 text-sm @4xl:h-auto @4xl:min-h-0 @4xl:flex-1 dark:border-zinc-700">
            <SourceEditor
              language={lang}
              value={code}
              onChange={(value) => {
                setCode(value);
                save(keyOf(lang), value);
                setOutcome(null);
              }}
            />
          </div>

          <p className="flex flex-wrap gap-x-3 text-xs text-zinc-500">
            <span className="tabular-nums">
              {lines} 行 · {(bytes / 1024).toFixed(1)} KB
            </span>
            <span>草稿自動儲存在這個瀏覽器，登出時清除</span>
          </p>
        </div>
      }
      second={
        <div className="flex min-h-0 flex-col gap-2 @4xl:h-full">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-zinc-500">
            <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {(targets.length > 0 || practice) && (
                <label className="flex items-center gap-1.5">
                  提交到
                  <Select
                    size="sm"
                    className="max-w-56"
                    options={targetOptions}
                    value={target}
                    onValueChange={(next) => {
                      setTarget(next);
                      setOutcome(null);
                      // Not accepted there: the nearest that is, with its draft or template.
                      const choices = languagesAt(next);
                      if (choices.length > 0 && !choices.includes(lang)) switchLanguage(pick(choices), false);
                    }}
                  />
                </label>
              )}
              <button
                type="button"
                onClick={runSampleTest}
                disabled={testing || cantTest !== null}
                title={cantTest ?? "檢查範例的答案對不對：不看時間，不算提交"}
                className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-900"
              >
                {testing ? "測試中…" : "測試"}
              </button>
              <button
                type="button"
                onClick={submit}
                // The cooldown only holds graded submissions back, as on the server.
                disabled={submitting || disabledReason !== null || (cooldown > 0 && target !== PRACTICE)}
                title={disabledReason ?? (cooldown > 0 && target !== PRACTICE ? `${cooldown} 秒後可以再提交` : undefined)}
                className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white tabular-nums hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
              >
                {submitting ? "提交中…" : cooldown > 0 && target !== PRACTICE ? `提交（${cooldown}）` : "提交"}
              </button>
            </span>
            {outcome ? (
              <p
                role={outcome.ok ? "status" : "alert"}
                className={`w-full text-right ${outcome.ok ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}
              >
                {outcome.text}
              </p>
            ) : (
              why.length > 0 && <p className="w-full text-right">{why.join("　")}</p>
            )}
          </div>

          <section aria-label="測試與提交紀錄" className="flex h-44 shrink-0 flex-col rounded-lg border border-zinc-200 @4xl:h-auto @4xl:min-h-0 @4xl:flex-1 dark:border-zinc-800">
            <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-3 py-1.5 text-xs dark:border-zinc-800">
              <div className="flex gap-4">
                {(
                  [
                    ["submissions", "提交紀錄"],
                    ["test", "測試結果"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={panel === id}
                    onClick={() => setPanel(id)}
                    className={panel === id ? "font-bold" : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {judging && <span className="text-sky-600 dark:text-sky-400">Judge 中，自動更新…</span>}
            </div>
            <div aria-live="polite" className="min-h-0 flex-1 overflow-y-auto text-xs">
              {panel === "test" ? (
                <TestPanel test={test} code={code} sampleCount={sampleCount} />
              ) : recent === null ? (
                <p className="px-3 py-2 text-zinc-500">載入中…</p>
              ) : recent.length === 0 ? (
                <p className="px-3 py-2 text-zinc-500">還沒有提交。</p>
              ) : (
                <table className="w-full">
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                    {recent.map((s) => (
                      <tr key={s.ref}>
                        <td className="px-3 py-1.5">
                          <Link href={`/submissions/${s.ref}`} className="font-mono text-zinc-500 hover:underline">
                            {formatRef(s.ref)}
                          </Link>
                        </td>
                        <td className="py-1.5">
                          <span className={`rounded px-1.5 py-0.5 font-medium ${verdictInfo[s.verdict].className}`}>
                            {verdictText(s.verdict)}
                          </span>
                        </td>
                        <td className="py-1.5 tabular-nums" title={casesLabel(s) ?? undefined}>
                          {pointsLabel(s) ?? casesLabel(s) ?? ""}
                        </td>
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
      }
    />
  );
}
