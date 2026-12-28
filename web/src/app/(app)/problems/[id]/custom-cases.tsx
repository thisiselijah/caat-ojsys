import { CUSTOM_CASE_MAX_BYTES, CUSTOM_CASES_MAX, type CustomCase } from "@/lib/test-run";

/** A case as typed; `expected` blank: none. */
export type CaseDraft = { input: string; expected: string };

/** What was saved in this browser: anything else than a list of cases counts as none. */
export function parseCases(saved: string | null): CaseDraft[] {
  try {
    const list: unknown = JSON.parse(saved ?? "[]");
    if (!Array.isArray(list)) return [];
    return list
      .filter((c): c is CaseDraft => typeof c?.input === "string" && typeof c?.expected === "string")
      .slice(0, CUSTOM_CASES_MAX)
      .map(({ input, expected }) => ({ input, expected }));
  } catch {
    return [];
  }
}

export const toSend = (cases: CaseDraft[]): CustomCase[] =>
  cases.map((c) => ({ input: c.input, expected: c.expected.trim() === "" ? null : c.expected }));

const utf8 = new TextEncoder();

/** Why the cases can't be tested as they are, or null. */
export function whyNotCases(cases: CaseDraft[], needExpected: boolean): string | null {
  for (const [i, c] of cases.entries()) {
    if (c.input.trim() === "") return `自訂測資 ${i + 1} 還沒有輸入`;
    if (needExpected && c.expected.trim() === "") return `自訂測資 ${i + 1} 還沒有預期輸出`;
    if ([c.input, c.expected].some((side) => utf8.encode(side).length > CUSTOM_CASE_MAX_BYTES)) {
      return `自訂測資 ${i + 1} 超過 ${CUSTOM_CASE_MAX_BYTES / 1024} KB`;
    }
  }
  return null;
}

const areaClass =
  "w-full resize-y rounded-md border border-zinc-300 bg-background px-2 py-1 font-mono text-xs text-zinc-900 outline-none focus:border-zinc-500 dark:border-zinc-700 dark:text-zinc-100";

/** The student's own test cases, run by 測試 after the samples. */
export function CustomCases({
  cases,
  onChange,
  needExpected,
}: {
  cases: CaseDraft[];
  onChange: (cases: CaseDraft[]) => void;
  /** Function problems: the output itself is never shown. */
  needExpected: boolean;
}) {
  const set = (i: number, side: keyof CaseDraft, value: string) =>
    onChange(cases.map((c, j) => (j === i ? { ...c, [side]: value } : c)));
  const sides = [
    ["input", "輸入"],
    ["expected", needExpected ? "預期輸出" : "預期輸出（留空＝只看程式輸出）"],
  ] as const;

  return (
    <div className="flex flex-col gap-3 px-3 py-2">
      <p className="text-zinc-500">按「測試」時和範例一起執行。只存在這個瀏覽器，登出時清除。</p>
      {cases.map((c, i) => (
        // Fully controlled, so their place is identity enough.
        <fieldset key={i} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between">
            <span className="font-medium">自訂測資 {i + 1}</span>
            <button
              type="button"
              aria-label={`刪除自訂測資 ${i + 1}`}
              onClick={() => onChange(cases.filter((_, j) => j !== i))}
              className="text-danger hover:underline"
            >
              刪除
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {sides.map(([side, label]) => (
              <label key={side} className="flex flex-col gap-1 text-zinc-500">
                {label}
                <textarea
                  value={c[side]}
                  onChange={(e) => set(i, side, e.target.value)}
                  rows={3}
                  spellCheck={false}
                  className={areaClass}
                />
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {cases.length < CUSTOM_CASES_MAX ? (
        <button
          type="button"
          onClick={() => onChange([...cases, { input: "", expected: "" }])}
          className="self-start font-medium underline-offset-4 hover:underline"
        >
          ＋ 新增測資（{cases.length}／{CUSTOM_CASES_MAX}）
        </button>
      ) : (
        <p className="text-zinc-500">最多 {CUSTOM_CASES_MAX} 筆</p>
      )}
    </div>
  );
}
