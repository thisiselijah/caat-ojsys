"use client";

import { useSyncExternalStore } from "react";
import type { Theme } from "@/lib/theme";

declare global {
  interface Window {
    /** Set by the script in <head> (src/lib/theme.ts). */
    __setTheme?: (theme: Theme) => void;
  }
}

// Both read <html>, which the script in <head> keeps up to date.
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
  return () => observer.disconnect();
}

/** Whether the page is dark right now, whatever made it so. False on the server. */
export function useIsDark(): boolean {
  return useSyncExternalStore(subscribe, () => document.documentElement.classList.contains("dark"), () => false);
}

function useTheme(): Theme | null {
  return useSyncExternalStore(
    subscribe,
    () => (document.documentElement.dataset.theme as Theme | undefined) ?? "system",
    // Unknown on the server: no button is shown as chosen until the browser says.
    () => null,
  );
}

const options: { value: Theme; label: string; icon: React.ReactNode }[] = [
  {
    value: "system",
    label: "跟隨系統",
    icon: (
      <>
        <rect x="3" y="4" width="14" height="10" rx="1.5" />
        <path d="M7 17h6M10 14v3" />
      </>
    ),
  },
  {
    value: "light",
    label: "淺色",
    icon: (
      <>
        <circle cx="10" cy="10" r="3.25" />
        <path d="M10 2.5v1.5M10 16v1.5M2.5 10H4M16 10h1.5M4.7 4.7l1.06 1.06M14.24 14.24l1.06 1.06M4.7 15.3l1.06-1.06M14.24 5.76l1.06-1.06" />
      </>
    ),
  },
  {
    value: "dark",
    label: "深色",
    icon: <path d="M16.5 12.2A6.75 6.75 0 0 1 7.8 3.5a6.75 6.75 0 1 0 8.7 8.7Z" />,
  },
];

/** 系統／淺色／深色, for every page: footers, the dashboard header, the workbench. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useTheme();
  return (
    <div
      role="group"
      aria-label="外觀"
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full border border-zinc-200 p-0.5 dark:border-zinc-800 ${className}`}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-label={o.label}
          aria-pressed={theme === null ? undefined : theme === o.value}
          title={o.label}
          onClick={() => window.__setTheme?.(o.value)}
          className={
            "rounded-full p-1 outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20 dark:focus-visible:ring-zinc-100/20 " +
            (theme === o.value
              ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
              : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100")
          }
        >
          <svg aria-hidden viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-3.5">
            {o.icon}
          </svg>
        </button>
      ))}
    </div>
  );
}
