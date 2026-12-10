import Link from "next/link";
import type { ReactNode } from "react";

/** The workbench's only way out: it has no dashboard navigation. */
export function BackToBank() {
  return (
    <Link href="/dashboard/problems" className="shrink-0 text-sm text-zinc-500 hover:underline dark:text-zinc-400">
      ← 題庫
    </Link>
  );
}

/** Tab strip of a workbench pane. */
export function PaneTabs<T extends string>({
  label,
  tabs,
  active,
  onSelect,
}: {
  label: string;
  tabs: { id: T; label: ReactNode }[];
  active: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex shrink-0 gap-1 overflow-x-auto border-b border-zinc-200 px-2 dark:border-zinc-800">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === active}
          onClick={() => onSelect(tab.id)}
          className={
            "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium " +
            (tab.id === active
              ? "border-zinc-900 dark:border-zinc-100"
              : "border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200")
          }
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export const linkButtonClass = "font-medium underline-offset-4 hover:underline disabled:opacity-50";
