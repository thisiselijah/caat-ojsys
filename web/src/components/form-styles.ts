// Shared Tailwind classes for form controls.

export const fieldClass =
  "rounded-md border border-zinc-300 bg-background px-3 py-2 text-sm outline-none " +
  "focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 " +
  "dark:border-zinc-700 dark:bg-zinc-900 dark:focus:border-zinc-300 dark:focus:ring-zinc-100/10";

export const primaryButtonClass =
  "rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-60 " +
  "dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

export function messageClass(status: "error" | "success"): string {
  return (
    "text-sm " +
    (status === "error" ? "text-danger" : "text-success")
  );
}

/** fieldClass for a field the server refused: its colours swapped, not added to (two borders would fight). */
export const invalidFieldClass = fieldClass
  .replace("border-zinc-300", "border-danger-solid")
  .replace("focus:border-zinc-900", "focus:border-danger-solid")
  .replace("focus:ring-zinc-900/10", "focus:ring-danger-solid/10")
  // The danger colours change with the theme by themselves.
  .replace(" dark:border-zinc-700", "");
