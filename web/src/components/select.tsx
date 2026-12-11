"use client";

import type { ComponentProps } from "react";
import { fieldClass } from "@/components/form-styles";

export type SelectOption<V extends string> = { value: V; label: string; disabled?: boolean };

// The arrow is placed by what it looks like, not by its box: its tip is as far from
// the border as the text on the left, and it sits on the middle of the text, which is
// a little below the middle of the line with our fonts (Songti TC, NewCM).
const sizes = {
  /** In forms: as tall as the inputs next to it. */
  md: { field: `${fieldClass} pr-8 leading-5`, arrow: "mr-[9px] translate-y-[2px]" },
  /** In toolbars. */
  sm: {
    field: "rounded-md border border-zinc-300 bg-background py-1 pr-6 pl-2 text-xs leading-5 dark:border-zinc-700 dark:bg-zinc-900",
    arrow: "mr-[5px] translate-y-[1.5px]",
  },
};

type Props<V extends string> = Omit<
  ComponentProps<"select">,
  "children" | "size" | "multiple" | "value" | "defaultValue" | "onChange"
> & {
  options: readonly SelectOption<V>[];
  /** Controlled: pass together with `onValueChange`. "" = the placeholder. */
  value?: V | "";
  /** Uncontrolled, for forms. May change, e.g. to what was sent when the server rejects a form. */
  defaultValue?: string;
  onValueChange?: (value: V) => void;
  /** An option of its own on top that can't be picked. */
  placeholder?: string;
  size?: keyof typeof sizes;
  /** Of the box around the select: for widths and layout. */
  className?: string;
};

/**
 * The dropdown of the site. A native <select> underneath, so forms, keyboard,
 * screen readers and the phone's own picker work as usual.
 */
export function Select<V extends string>({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  size = "md",
  className = "",
  ...props
}: Props<V>) {
  return (
    <span className={`relative inline-grid grid-cols-[minmax(0,1fr)] ${className}`}>
      <select
        // React ignores a new defaultValue of a mounted <select>, and resets the form
        // after an action: without a remount a rejected form would lose the choice.
        key={defaultValue}
        value={value}
        defaultValue={value === undefined ? (defaultValue ?? (placeholder === undefined ? undefined : "")) : undefined}
        onChange={onValueChange && ((e) => onValueChange(e.currentTarget.value as V))}
        className={
          "col-start-1 row-start-1 min-w-0 cursor-pointer appearance-none text-ellipsis text-zinc-900 " +
          "disabled:cursor-not-allowed disabled:opacity-60 dark:text-zinc-100 dark:[color-scheme:dark] " +
          sizes[size].field
        }
        {...props}
      >
        {placeholder !== undefined && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <svg
        aria-hidden
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        className={`pointer-events-none col-start-1 row-start-1 size-4 self-center justify-self-end text-zinc-500 ${sizes[size].arrow}`}
      >
        <path d="m5 7.5 5 5 5-5" />
      </svg>
    </span>
  );
}
