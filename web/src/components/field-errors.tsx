"use client";

import { useEffect, useId, useRef } from "react";
import { fieldClass, invalidFieldClass } from "@/components/form-styles";

/**
 * A server error about one field, shown at that field: red border, the message
 * under it, aria-invalid, and the focus moved there. Wrap the fields in an element
 * with `ref={box}`; each field needs its `name` (or `data-field`, if a hidden input has that).
 */
export function useFieldErrors<F extends string>(error: { field?: F; message: string } | undefined) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!error?.field) return;
    box.current?.querySelector<HTMLElement>(`[name="${error.field}"]:not([type="hidden"]), [data-field="${error.field}"]`)?.focus();
  }, [error]);

  const invalid = (field: F) => error?.field === field;
  const errorId = (field: F) => `${id}-${field}-error`;
  return {
    box,
    invalid,
    /** fieldClass, red when the error is about `field`. */
    cls: (field: F) => (invalid(field) ? invalidFieldClass : fieldClass),
    /** Spread on the field. */
    props: (field: F) => ({
      "aria-invalid": invalid(field) || undefined,
      "aria-describedby": invalid(field) ? errorId(field) : undefined,
    }),
    /** Put under the field. */
    message: (field: F) =>
      invalid(field) && (
        <p id={errorId(field)} className="text-xs text-danger">
          {error?.message}
        </p>
      ),
  };
}
