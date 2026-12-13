import type { ReactNode } from "react";

type WindowProps = {
  /** Text set into the top-left border; omit for a plain box. */
  title?: string;
  /** Right-aligned text in the top border, e.g. the logged-in account. */
  status?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
};

/**
 * Terminal-style window: a single-line box with the title set into the top
 * border, monospace text, dark background in both color schemes.
 *
 * The size depends only on the browser window (width up to 28rem, height
 * clamp(18rem, 50vh, 26rem)), never on the content: whatever doesn't fit
 * scrolls inside, and the footer stays pinned to the bottom.
 */
export function TuiWindow({ title, status, children, footer, className = "" }: WindowProps) {
  return (
    <div
      className={
        "relative flex h-[clamp(18rem,50vh,26rem)] w-full max-w-md flex-col border border-zinc-500 bg-zinc-950 px-6 pb-5 " +
        "font-mono text-sm text-zinc-200 shadow-xl " +
        // Extra top space only when something sits in the top border.
        (title || status ? "pt-8 " : "pt-5 ") +
        className
      }
    >
      {title && (
        <h2 className="absolute -top-2.5 left-4 bg-zinc-950 px-2 text-sm leading-5 font-semibold text-term-accent">
          {title}
        </h2>
      )}
      {status && (
        <p className="absolute -top-2.5 right-4 max-w-[60%] truncate bg-zinc-950 px-2 leading-5 text-zinc-400">
          {status}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto break-words">{children}</div>
      {footer && (
        <div className="mt-4 shrink-0 border-t border-dashed border-zinc-700 pt-3 text-xs text-zinc-400">
          {footer}
        </div>
      )}
    </div>
  );
}
