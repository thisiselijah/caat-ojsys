// The time half of src/components/date-time-input.tsx. No imports, so that
// e2e/time-input.test.mjs runs the real function.

/** What a time may be typed as, 24-hour: 09:30, 9:30, 0930, 930. For `pattern`. */
export const TIME_PATTERN = "([01]?[0-9]|2[0-3]):?[0-5][0-9]";

/** Such a time as "HH:mm"; anything else as it is, for the form to refuse. */
export function normalizeTime(typed: string): string {
  const text = typed.normalize("NFKC").trim();
  if (!new RegExp(`^${TIME_PATTERN}$`).test(text)) return typed;
  const digits = text.replace(":", "").padStart(4, "0");
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}
