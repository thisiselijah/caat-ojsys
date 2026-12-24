import type { ReactNode } from "react";

const tones = {
  neutral: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
  /** Over: fainter than neutral. */
  muted: "bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500",
  strong: "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900",
  info: "bg-info-soft text-info-strong",
  success: "bg-success-soft text-success-strong",
  warning: "bg-warning-soft text-warning-strong",
  danger: "bg-danger-soft text-danger-strong",
};

export type BadgeTone = keyof typeof tones;

/** A small round label. `className`: for its place in the layout, not its looks. */
export function Badge({
  tone = "neutral",
  id,
  className = "",
  children,
}: {
  tone?: BadgeTone;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span id={id} className={`rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}
