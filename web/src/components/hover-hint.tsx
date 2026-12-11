import { useId, type ReactNode } from "react";

/**
 * Details that show on hover or keyboard focus, to keep a crowded table clean.
 * Plain CSS, so it works in server components. The box is positioned against the
 * trigger: keep the container's overflow visible or it gets clipped.
 */
export function HoverHint({
  trigger,
  label,
  children,
  align = "start",
}: {
  /** What sits in the page: an icon, a number… */
  trigger: ReactNode;
  /** The trigger's name for screen readers, e.g. 「3 個問題」. */
  label: string;
  children: ReactNode;
  align?: "start" | "end";
}) {
  const id = useId();
  return (
    <span className="group relative inline-flex align-middle">
      {/* A button so a tap (on a phone) or Tab gives it focus, which opens the box too. */}
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        className="inline-flex cursor-help rounded outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20 dark:focus-visible:ring-zinc-100/20"
      >
        {trigger}
      </button>
      {/* The gap above the box is padding, not margin: the pointer can cross it to reach links inside. */}
      <span
        id={id}
        role="tooltip"
        className={
          "invisible absolute top-full z-20 w-max max-w-72 pt-1.5 opacity-0 transition-opacity " +
          "group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100 " +
          (align === "end" ? "right-0" : "left-0")
        }
      >
        <span className="block rounded-md border border-zinc-200 bg-white p-2.5 text-left text-xs font-normal whitespace-normal text-zinc-700 shadow-lg dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
          {children}
        </span>
      </span>
    </span>
  );
}

/** The 「!」 of a hint about problems. */
export function WarningIcon() {
  return (
    <span
      aria-hidden
      className="inline-flex size-4 items-center justify-center rounded-full bg-amber-500 text-[11px] leading-none font-bold text-white dark:bg-amber-400 dark:text-zinc-900"
    >
      !
    </span>
  );
}
