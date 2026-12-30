"use client";

import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { fieldClass } from "@/components/form-styles";
import { Table } from "@/components/table";
import { DEFAULT_SORT, nextSort, sortAccounts, type Sortable, type SortKey } from "./account-sort";

export type AccountRow = Sortable & {
  /** What a search looks in: the account, the identity, the courses a TA assists. */
  text: string;
  /** The table row, rendered on the server. */
  row: ReactNode;
};

/** Lower case, full-width letters and digits as half-width ("Ｓ１" → "s1"). */
const fold = (s: string) => s.normalize("NFKC").toLowerCase();

const columns: { label: string; sort?: SortKey }[] = [
  { label: "ID" },
  { label: "帳號" },
  { label: "身分", sort: "identity" },
  { label: "建立時間" },
  { label: "上次登入", sort: "lastLogin" },
  { label: "操作" },
];

/**
 * The account table, with a search above it and sorted by the headers that are buttons. Every word must be found (in any
 * order): "助教 程式" is the TAs of a course with 程式 in its name.
 */
export function AccountSearch({ rows }: { rows: AccountRow[] }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState(DEFAULT_SORT);
  // Typing stays quick with thousands of rows: the table follows a beat behind.
  const words = fold(useDeferredValue(query)).split(/\s+/).filter(Boolean);
  const sorted = useMemo(() => sortAccounts(rows, sort), [rows, sort]);
  const folded = useMemo(() => sorted.map((r) => fold(r.text)), [sorted]);
  const shown = words.length === 0 ? sorted : sorted.filter((_, i) => words.every((w) => folded[i].includes(w)));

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
      <Table
        head={columns.map(({ label, sort: by }) => {
          if (!by) {
            return (
              <th key={label} className="px-4 py-2 font-medium">
                {label}
              </th>
            );
          }
          const active = sort.by === by;
          // As the values go down the page: the latest login first is descending.
          const up = (by === "lastLogin") === sort.reversed;
          return (
            <th key={label} className="px-4 py-2 font-medium" aria-sort={active ? (up ? "ascending" : "descending") : undefined}>
              <button
                type="button"
                onClick={() => setSort(nextSort(sort, by))}
                title={`依${label}排序`}
                className="whitespace-nowrap underline-offset-4 hover:underline"
              >
                {label}
                <span aria-hidden className={`ml-1 ${active ? "" : "text-zinc-400"}`}>
                  {active ? (up ? "↑" : "↓") : "↕"}
                </span>
              </button>
            </th>
          );
        })}
      >
        {shown.map((r) => r.row)}
        {shown.length === 0 && (
          <tr>
            <td colSpan={columns.length} className="px-4 py-6 text-center text-zinc-500">
              沒有符合「{query.trim()}」的帳號。
            </td>
          </tr>
        )}
      </Table>
    </section>
  );
}
