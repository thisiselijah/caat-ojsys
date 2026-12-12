"use client";

import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { fieldClass } from "@/components/form-styles";

export type AccountRow = {
  id: number;
  /** What a search looks in: the account, the identity, the courses a TA assists. */
  text: string;
  /** The table row, rendered on the server. */
  row: ReactNode;
};

/** Lower case, full-width letters and digits as half-width ("Ｓ１" → "s1"). */
const fold = (s: string) => s.normalize("NFKC").toLowerCase();

/**
 * The account table, with a search above it. Every word must be found (in any
 * order): "助教 程式" is the TAs of a course with 程式 in its name.
 */
export function AccountSearch({ rows, head }: { rows: AccountRow[]; head: ReactNode }) {
  const [query, setQuery] = useState("");
  // Typing stays quick with thousands of rows: the table follows a beat behind.
  const words = fold(useDeferredValue(query)).split(/\s+/).filter(Boolean);
  const folded = useMemo(() => rows.map((r) => fold(r.text)), [rows]);
  const shown = words.length === 0 ? rows : rows.filter((_, i) => words.every((w) => folded[i].includes(w)));

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">
          所有帳號{" "}
          <span className="text-sm font-normal text-zinc-500" aria-live="polite">
            （{words.length === 0 ? rows.length : `${shown.length}／${rows.length}`}）
          </span>
        </h2>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="搜尋帳號"
          placeholder="搜尋帳號、身分或課程"
          autoComplete="off"
          spellCheck={false}
          className={`w-full sm:w-72 ${fieldClass}`}
        />
      </div>
      <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
        <table className="w-full text-left text-sm">
          {head}
          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {shown.map((r) => r.row)}
            {shown.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                  沒有符合「{query.trim()}」的帳號。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
