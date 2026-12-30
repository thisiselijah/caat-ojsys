// 匯入檔案: which of the chosen files make a test case. No imports, so that
// e2e/testcase-files.test.mjs runs the real function.

/** One case to import, or why its files can't be (`problem`). */
export type FileCase<F> = { name: string; input: F | null; output: F | null; problem: string | null };

/**
 * Pairs `1.in` with `1.out` or `1.ans`, by name, in natural order (2 before 10). An input
 * alone is a case without an answer yet; everything else that doesn't pair up is kept
 * with its problem, so that nothing is left out unsaid.
 */
export function pairFiles<F extends { name: string; size: number }>(files: F[], maxBytes: number): FileCase<F>[] {
  const groups = new Map<string, { inputs: F[]; outputs: F[] }>();
  const cases: FileCase<F>[] = [];
  for (const file of files) {
    const match = /^(.+)\.(in|out|ans)$/i.exec(file.name);
    if (!match) {
      cases.push({ name: file.name, input: null, output: null, problem: "不是 .in、.out 或 .ans 檔" });
      continue;
    }
    const group = groups.get(match[1]) ?? { inputs: [], outputs: [] };
    groups.set(match[1], group);
    (match[2].toLowerCase() === "in" ? group.inputs : group.outputs).push(file);
  }
  for (const [name, { inputs, outputs }] of groups) {
    const large = [...inputs, ...outputs].find((f) => f.size > maxBytes);
    const problem =
      inputs.length > 1 || outputs.length > 1
        ? `檔名重複：${[...(inputs.length > 1 ? inputs : []), ...(outputs.length > 1 ? outputs : [])].map((f) => f.name).join("、")}`
        : inputs.length === 0
          ? "只有答案，沒有輸入檔"
          : large
            ? `「${large.name}」超過 ${maxBytes / 1024 / 1024} MB`
            : null;
    cases.push({ name, input: inputs[0] ?? null, output: outputs[0] ?? null, problem });
  }
  return cases.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

/**
 * The subtask a file name suggests: `1-2` is in `1`. Only for a number, or a subtask that is
 * there: `test-1`, `test-2`… are more likely just numbered than all of one subtask.
 */
export function suggestSubtask(name: string, existing: string[]): string {
  const prefix = /^(.+)-[^-]+$/.exec(name)?.[1] ?? "";
  return /^\d+$/.test(prefix) || existing.includes(prefix) ? prefix : "";
}

/**
 * The subtask shown for a case, and sent: what was typed for it (blank: none), else the one
 * set for every case, else what its name suggests. (verification/import_subtask.py)
 */
export function chosenSubtask(name: string, typed: string | undefined, forAll: string, existing: string[]): string {
  return typed ?? (forAll.trim() || suggestSubtask(name, existing));
}

/** Cuts the cases, in order, into batches of at most `maxBytes` (a larger case goes alone). */
export function batches<T extends { input: { size: number }; output: { size: number } | null }>(cases: T[], maxBytes: number): T[][] {
  const all: T[][] = [];
  let room = 0;
  for (const c of cases) {
    const size = c.input.size + (c.output?.size ?? 0);
    if (all.length === 0 || size > room) {
      all.push([]);
      room = maxBytes;
    }
    all[all.length - 1].push(c);
    room -= size;
  }
  return all;
}
