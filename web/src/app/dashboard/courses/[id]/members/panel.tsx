"use client";

import { useState, type ReactNode } from "react";

/**
 * One fold of the members page. Several can be open at once: creating accounts and then
 * looking at who joined shouldn't close one to open the other.
 *
 * `defaultOpen` is read once: a server refresh after an action (counts change, so would
 * the default) never opens or closes a fold under the teacher's hands.
 */
export function Panel({
  title,
  meta,
  defaultOpen = false,
  children,
}: {
  title: string;
  meta?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open] = useState(defaultOpen);
  return (
    <details open={open} className="group rounded-xl border border-zinc-200 dark:border-zinc-800">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-5 py-4 hover:bg-zinc-50 group-open:rounded-b-none dark:hover:bg-zinc-900 [&::-webkit-details-marker]:hidden">
        <svg
          aria-hidden
          viewBox="0 0 20 20"
          fill="currentColor"
          className="size-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-90"
        >
          <path
            fillRule="evenodd"
            d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.17 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z"
            clipRule="evenodd"
          />
        </svg>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h3 className="whitespace-nowrap font-medium">{title}</h3>
          {meta !== undefined && <span className="text-sm text-zinc-500 dark:text-zinc-400">{meta}</span>}
        </div>
      </summary>
      <div className="flex flex-col gap-4 border-t border-zinc-200 px-5 py-4 dark:border-zinc-800">{children}</div>
    </details>
  );
}
