"use client";

import { useState, type AriaAttributes } from "react";
import { normalizeTime, TIME_PATTERN } from "@/lib/time-input";

/**
 * A date and a 24-hour time, sent as `name` in the format of <input type="datetime-local">
 * ("YYYY-MM-DDTHH:mm", "" when both are empty). Not that input itself: whether it shows
 * 上午／下午 is up to the browser's language, and a page can't change it.
 * `value` has the time as "HH:mm" while it is being typed ("930" is 09:30 at once): were it
 * only on blur, hints that depend on it would move the button being clicked.
 */
export function DateTimeInput({
  name,
  label,
  value,
  onChange,
  required = false,
  className,
  ...aria
}: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  /** Of each of the two inputs. */
  className: string;
} & Pick<AriaAttributes, "aria-invalid" | "aria-describedby">) {
  const [date, time = ""] = value.split("T");
  const set = (d: string, t: string) => onChange(d || t ? `${d}T${t}` : "");
  // As typed, until the field is left or `value` is set to something else.
  const [typed, setTyped] = useState<string | null>(null);
  // One without the other is no time.
  const needed = required || value !== "";

  return (
    <span role="group" aria-label={label} className="flex gap-2">
      <input
        type="date"
        aria-label={`${label}日期`}
        data-field={name}
        required={needed}
        max="9999-12-31"
        value={date}
        onChange={(e) => set(e.currentTarget.value, time)}
        className={`min-w-0 flex-1 tabular-nums ${className}`}
        {...aria}
      />
      <input
        type="text"
        aria-label={`${label}時間（24 小時制）`}
        title="24 小時制，例如 23:59"
        placeholder="23:59"
        inputMode="numeric"
        autoComplete="off"
        maxLength={5}
        pattern={TIME_PATTERN}
        required={needed}
        value={typed !== null && normalizeTime(typed) === time ? typed : time}
        onChange={(e) => {
          setTyped(e.currentTarget.value);
          set(date, normalizeTime(e.currentTarget.value));
        }}
        onBlur={() => setTyped(null)}
        className={`w-20 tabular-nums ${className}`}
        {...aria}
      />
      <input type="hidden" name={name} value={value} />
    </span>
  );
}
