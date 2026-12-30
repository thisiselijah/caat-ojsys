"use client";

import { useCallback, useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { Flash } from "@/components/flash";
import { usePendingSubmissions } from "@/components/pending-submissions";
import { Select, type SelectOption } from "@/components/select";
import { SourceEditor } from "@/components/source-editor";
import { Split } from "@/components/split";
import type { ProblemMode } from "@/db/schema";
import type { AssignmentStatus } from "@/lib/assignments";
import { casesKey, draftKey } from "@/lib/draft-key";
import { addPending, dismissAnswer, newKey, onPendingChange, readAnswers } from "@/lib/pending-submissions";
import { DEFAULT_LANGUAGE, MAX_SOURCE_BYTES, getLanguage, languageNames, type LanguageId } from "@/lib/languages";
import type { CustomCase, TestResult } from "@/lib/test-run";
import { SUBMIT_COOLDOWN_SECONDS } from "@/lib/verdicts";
import { CustomCases, parseCases, toSend, whyNotCases, type CaseDraft } from "./custom-cases";
import { LANG_KEY, load, remove, removeLegacyDrafts, save } from "./draft-storage";
import { RecentSubmissionsTable, useRecentSubmissions } from "./recent-submissions";
import { TestPanel, type TestState } from "./test-panel";

type Target = { assignmentId: number; label: string; status: AssignmentStatus; asStudent: boolean; languages: LanguageId[] };

/** The submit target is an assignment's id, practice, or nothing open. */
const PRACTICE = "practice";
const NO_TARGET = "";

/** The answer to the last submit. `waiting`: not sent yet, it stays until it is. */
type Outcome = { text: string; waiting?: boolean };

const statusNote: Record<AssignmentStatus, string> = { open: "", upcoming: "（未開始）", ended: "（已截止）" };

const secondaryButton =
  "rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-900";
const primaryButton =
  "rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white tabular-nums hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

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
  references,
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
  /** The offline C/C++ reference per language, where installed (lib/cppreference.ts). */
  references: Partial<Record<LanguageId, string>>;
}) {
  // ── Where to submit, and in which language ────────────────────────────────
  const [target, setTarget] = useState(() => initialTarget(targets, defaultAssignmentId, practice));
  const isPractice = target === PRACTICE;

  /** The problem's languages, within what the assignment `t` accepts. */
  const languagesAt = (t: string) => {
    const accepted = findTarget(targets, t)?.languages;
    return problemLanguages.filter((l) => !accepted || accepted.includes(l));
  };
  const offered = languagesAt(target);

  /** The language last used if among `choices`, else C++ if it is, else the first. */
  const pick = (choices: LanguageId[]): LanguageId => {
    const saved = load(LANG_KEY);
    const fallback = choices.includes(DEFAULT_LANGUAGE) ? DEFAULT_LANGUAGE : (choices[0] ?? problemLanguages[0] ?? DEFAULT_LANGUAGE);
    return choices.find((l) => l === saved) ?? fallback;
  };
  const [lang, setLang] = useState<LanguageId>(() => pick(offered));

  // ── The code: this language's draft, else where the problem starts from ───
  const keyOf = (l: LanguageId) => draftKey(owner, problemId, l, mode === "function");
  const templateFor = (l: LanguageId) => (mode === "function" ? (starters[l] ?? "") : getLanguage(l).template);
  const [code, setCode] = useState(() => {
    removeLegacyDrafts();
    return load(keyOf(lang)) ?? templateFor(lang);
  });
  const bytes = utf8.encode(code).length;

  // ── The student's own test cases, the same in every language ──────────────
  const ownCasesKey = casesKey(owner, problemId);
  const [cases, setCases] = useState<CaseDraft[]>(() => parseCases(load(ownCasesKey)));
  const editCases = (next: CaseDraft[]) => {
    setCases(next);
    if (next.length > 0) save(ownCasesKey, JSON.stringify(next));
    else remove(ownCasesKey);
  };

  // ── Submitting, testing, and what came back ───────────────────────────────
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const clearOutcome = useCallback(() => setOutcome(null), []);
  // A press is kept in this browser and sent by every tab until the server answers
  // (src/components/pending-submissions.tsx): never lost, and never made twice.
  const [myKey, setMyKey] = useState<string | null>(null);
  const pending = usePendingSubmissions();
  const mine = pending.find((p) => p.key === myKey);
  const submitting = pending.some((p) => p.problemId === problemId);
  const [cooldown, startCooldown] = useCooldown();
  const coolingDown = cooldown > 0 && !isPractice; // practice isn't held back, as on the server
  const { recent, judging, reload, stale } = useRecentSubmissions(problemId);
  const [test, setTest] = useState<TestState>({ status: "idle" });
  const testing = test.status === "running";
  const [panel, setPanel] = useState<"test" | "cases" | "submissions">("submissions");

  // ── Why the buttons may be off ────────────────────────────────────────────
  const tooLarge = bytes > MAX_SOURCE_BYTES;
  const empty = code.trim() === "";
  const cantTest = whyNoTest({ caseCount: sampleCount + cases.length, tooLarge, empty }) ?? whyNotCases(cases, mode === "function");
  const cantSubmit = whyNoSubmit({
    offered,
    accepted: findTarget(targets, target)?.languages ?? [],
    problemLanguages,
    tooLarge,
    noTarget: target === NO_TARGET,
    hasTargets: targets.length > 0,
    empty,
  });

  // ── Actions ───────────────────────────────────────────────────────────────
  const editCode = (value: string) => {
    setCode(value);
    save(keyOf(lang), value);
    setOutcome(null);
  };

  // Another tab saved this draft (the problem open twice): show what it saved, so that
  // typing here doesn't overwrite that tab's work with older code (verification/ExamDrafts.tla).
  // Listened for once and never replaced, as takeAnswer below (verification/SubmitAnswer.tla).
  const takeOtherTabsDraft = useEffectEvent((e: StorageEvent) => {
    if (e.storageArea === localStorage && e.key === ownCasesKey) setCases(parseCases(e.newValue));
    if (e.storageArea !== localStorage || e.key !== keyOf(lang)) return;
    setCode(e.newValue ?? templateFor(lang)); // removed there (back to the template): here too
  });
  useEffect(() => {
    const onStorage = (e: StorageEvent) => takeOtherTabsDraft(e);
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  /** `remember`: the student chose it (not a switch forced by another assignment). */
  const switchLanguage = (next: LanguageId, remember = true) => {
    setOutcome(null);
    setLang(next);
    setCode(load(keyOf(next)) ?? templateFor(next));
    if (remember) save(LANG_KEY, next);
  };

  const switchTarget = (next: string) => {
    setTarget(next);
    setOutcome(null);
    // Not accepted there: the nearest that is, with its draft or template.
    const choices = languagesAt(next);
    if (choices.length > 0 && !choices.includes(lang)) switchLanguage(pick(choices), false);
  };

  const resetToTemplate = () => {
    remove(keyOf(lang));
    setCode(templateFor(lang));
  };

  const runSampleTest = async () => {
    setPanel("test");
    setTest({ status: "running" });
    setTest(await runTest({ problemId, language: lang, code, cases: toSend(cases) }));
  };

  const submit = () => {
    const key = newKey();
    setOutcome(null);
    setMyKey(key);
    addPending({ key, problemId, assignmentId: isPractice ? null : Number(target), language: lang, code });
  };

  // The answer, whichever tab got it. Listened for once, from mount on, and never
  // replaced: when another tab gets the answer it comes as a storage event, the browser
  // lets React re-render between that event's listeners, and a listener replaced then
  // (as one with myKey in its deps was) misses the event, and with it the answer.
  const takeAnswer = useEffectEvent(() => {
    if (!myKey) return;
    const answer = readAnswers().find((a) => a.key === myKey);
    if (!answer) return;
    dismissAnswer(myKey); // shown here, not in the banner
    setMyKey(null);
    const { result } = answer;
    if (!result.ok) return setOutcome({ text: result.error });
    // Accepted: no note, which would move the panel below. The list there shows it.
    if (!isPractice) startCooldown();
    setPanel("submissions");
    reload();
  });
  useEffect(() => onPendingChange(() => takeAnswer()), []);
  const note: Outcome | null =
    mine && mine.failures > 0
      ? { waiting: true, text: "伺服器暫時無法連線：這次提交存在這台電腦上，恢復後會自動送出，不用再按提交。" }
      : outcome;

  // ── Layout: the editor above; buttons, then test results or submissions below ──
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
          <div className="flex flex-wrap items-baseline gap-3 text-sm">
            <label className="flex items-baseline gap-2">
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
            {references[lang] && (
              // A new tab: the code stays as it is. Open in exams too: the language, not answers.
              <a
                href={references[lang]}
                target="_blank"
                rel="noopener"
                title="cppreference.com 的離線版（內容採 CC-BY-SA 3.0 授權），在新分頁開啟"
                className="text-xs text-zinc-500 underline-offset-4 hover:text-zinc-800 hover:underline dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                {lang === "c" ? "C 參考" : "C++ 參考"} ↗
              </a>
            )}
            {/* Keyed: switching language closes a half-asked confirm. */}
            <ResetTemplateButton key={lang} onReset={resetToTemplate} />
          </div>

          {/* Fixed height when stacked; fills its pane when the panes are side by side. */}
          <div className="h-105 overflow-hidden rounded-lg border border-zinc-300 text-sm @4xl:h-auto @4xl:min-h-0 @4xl:flex-1 dark:border-zinc-700">
            <SourceEditor language={lang} value={code} onChange={editCode} />
          </div>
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
                    options={targetOptions(targets, target, practice)}
                    value={target}
                    onValueChange={switchTarget}
                  />
                </label>
              )}
              <button
                type="button"
                onClick={runSampleTest}
                disabled={testing || cantTest !== null}
                title={cantTest ?? "檢查範例和自訂測資的答案對不對：不看時間，不算提交"}
                className={secondaryButton}
              >
                {testing ? "測試中…" : "測試"}
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={submitting || cantSubmit !== null || coolingDown}
                title={cantSubmit ?? (coolingDown ? `${cooldown} 秒後可以再提交` : undefined)}
                className={primaryButton}
              >
                {submitting ? (mine && mine.failures === 0 ? "提交中…" : "等待送出…") : coolingDown ? `提交 (${cooldown})` : "提交"}
              </button>
            </span>
            <SubmitNote outcome={note} onGone={clearOutcome} blocked={blockedNotes(cantTest, cantSubmit)} />
          </div>

          <section
            aria-label="測試與提交紀錄"
            className="flex h-44 shrink-0 flex-col rounded-lg border border-zinc-200 @4xl:h-auto @4xl:min-h-0 @4xl:flex-1 dark:border-zinc-800"
          >
            <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-3 py-1.5 text-xs dark:border-zinc-800">
              <div className="flex gap-4">
                <PanelTab active={panel === "submissions"} onClick={() => setPanel("submissions")}>
                  提交紀錄
                </PanelTab>
                <PanelTab active={panel === "test"} onClick={() => setPanel("test")}>
                  測試結果
                </PanelTab>
                <PanelTab active={panel === "cases"} onClick={() => setPanel("cases")}>
                  自訂測資{cases.length > 0 && `（${cases.length}）`}
                </PanelTab>
              </div>
              {judging && <span className="text-info">Judge 中，自動更新…</span>}
            </div>
            {/* relative: sr-only text in the verdict badges is absolute; without a containing
                block here it escapes the scroll box and makes the whole page scroll. */}
            <div aria-live="polite" className="relative min-h-0 flex-1 overflow-y-auto text-xs">
              {panel === "test" ? (
                <TestPanel test={test} code={code} cases={toSend(cases)} sampleCount={sampleCount} />
              ) : panel === "cases" ? (
                <CustomCases cases={cases} onChange={editCases} needExpected={mode === "function"} />
              ) : (
                <RecentSubmissionsTable recent={recent} stale={stale} />
              )}
            </div>
          </section>
        </div>
      }
    />
  );
}

// ── Targets ─────────────────────────────────────────────────────────────────

function findTarget(targets: Target[], value: string): Target | undefined {
  return targets.find((t) => String(t.assignmentId) === value);
}

/**
 * The assignment from the URL if it's open, else the first open one they take as a
 * student, else practice (a TA's submission to their own course is on purpose).
 */
function initialTarget(targets: Target[], defaultAssignmentId: number | null, practice: boolean): string {
  const open = targets.filter((t) => t.status === "open");
  const preferred =
    open.find((t) => t.assignmentId === defaultAssignmentId) ?? open.find((t) => t.asStudent || !practice);
  if (preferred) return String(preferred.assignmentId);
  return practice ? PRACTICE : NO_TARGET;
}

function targetOptions(targets: Target[], target: string, practice: boolean): SelectOption<string>[] {
  return [
    ...(target === NO_TARGET ? [{ value: NO_TARGET, label: "—" }] : []),
    ...targets.map((t) => ({
      value: String(t.assignmentId),
      label: t.label + statusNote[t.status],
      disabled: t.status !== "open",
    })),
    ...(practice ? [{ value: PRACTICE, label: "練習（不計分）" }] : []),
  ];
}

// ── Why a button is off ─────────────────────────────────────────────────────
// Testing doesn't depend on where it would be submitted: it works after the deadline, too.

function whyNoTest({ caseCount, tooLarge, empty }: { caseCount: number; tooLarge: boolean; empty: boolean }) {
  if (caseCount === 0) return "這題沒有範例測資，可以先加自訂測資";
  if (tooLarge) return "程式碼太大";
  if (empty) return "程式碼是空的";
  return null;
}

function whyNoSubmit(c: {
  offered: LanguageId[];
  accepted: LanguageId[];
  problemLanguages: LanguageId[];
  tooLarge: boolean;
  noTarget: boolean;
  hasTargets: boolean;
  empty: boolean;
}) {
  // The assignment's languages and the problem's have nothing in common (a setup mistake).
  if (c.offered.length === 0) {
    return `這份作業開放 ${languageNames(c.accepted)}，這題只能用 ${languageNames(c.problemLanguages)}，請告知助教`;
  }
  if (c.tooLarge) return `超過 ${MAX_SOURCE_BYTES / 1024} KB 上限`;
  if (c.noTarget) return c.hasTargets ? "作業不在開放期間" : "這題不在你可以提交的作業中";
  if (c.empty) return "程式碼是空的";
  return null;
}

/** Shown under the buttons (a tooltip alone misses touch and keyboard); a shared reason once. */
function blockedNotes(cantTest: string | null, cantSubmit: string | null): string[] {
  if (cantTest !== null && cantTest === cantSubmit) return [`不能測試或提交：${cantTest}`];
  const notes: string[] = [];
  if (cantTest) notes.push(`不能測試：${cantTest}`);
  if (cantSubmit) notes.push(`不能提交：${cantSubmit}`);
  return notes;
}

// ── Small parts ─────────────────────────────────────────────────────────────

/** Why the last submit was refused (fading; "waiting" stays until it is sent), else why the buttons are off. */
function SubmitNote({ outcome, onGone, blocked }: { outcome: Outcome | null; onGone: () => void; blocked: string[] }) {
  if (outcome?.waiting) {
    return (
      <p role="status" className="w-full text-right text-warning">
        {outcome.text}
      </p>
    );
  }
  if (outcome) {
    return (
      <Flash of={outcome} tone="error" small className="w-full text-right" onGone={onGone}>
        {outcome.text}
      </Flash>
    );
  }
  if (blocked.length === 0) return null;
  return <p className="w-full text-right">{blocked.join("　")}</p>;
}

function ResetTemplateButton({ onReset }: { onReset: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <span className="ml-auto flex items-center gap-3 text-xs text-zinc-500">
      {confirming ? (
        <>
          <span>清除草稿並還原範本？</span>
          <button
            type="button"
            onClick={() => {
              onReset();
              setConfirming(false);
            }}
            className="font-medium text-danger hover:underline"
          >
            確定
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="hover:underline">
            取消
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="hover:underline">
          還原範本
        </button>
      )}
    </span>
  );
}

function PanelTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={active ? "font-bold" : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"}
    >
      {children}
    </button>
  );
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const utf8 = new TextEncoder();

/** Seconds until the server takes another graded submission to this problem (SUBMIT_COOLDOWN_SECONDS), ticking down. */
function useCooldown(): [seconds: number, start: () => void] {
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= until) clearInterval(timer); // done: no more re-renders every 250 ms
    }, 250);
    return () => clearInterval(timer);
  }, [until]);
  const start = useCallback(() => {
    setNow(Date.now());
    setUntil(Date.now() + SUBMIT_COOLDOWN_SECONDS * 1000);
  }, []);
  return [Math.max(0, Math.ceil((until - now) / 1000)), start];
}

async function runTest(body: { problemId: number; language: LanguageId; code: string; cases: CustomCase[] }): Promise<TestState> {
  try {
    const res = await fetch("/api/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = (await res.json().catch(() => null)) as TestResult | { error: string } | null;
    if (!answer || "error" in answer) return { status: "failed", message: answer?.error ?? "連不上伺服器，請稍後再試（程式碼存在這台電腦上，不會遺失）" };
    return { status: "finished", result: answer, code: body.code, cases: body.cases };
  } catch {
    return { status: "failed", message: "連不上伺服器，請檢查網路後再試" };
  }
}
