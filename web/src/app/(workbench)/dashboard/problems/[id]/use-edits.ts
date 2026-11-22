import { useState } from "react";
import type { Edits, Field, Fields } from "./fields";

/**
 * Unsaved edits over the stored fields. Untouched fields follow the server
 * (someone else's save shows up on refresh); edited ones remember what they
 * started from, so that the save can tell whether it still applies.
 */
export function useEdits(stored: Fields) {
  const [edits, setEdits] = useState<Edits>({});

  const values = { ...stored };
  for (const key of Object.keys(edits) as Field[]) values[key] = edits[key]!.to;

  const change = (key: Field, to: string) =>
    setEdits((prev) => {
      const from = prev[key]?.from ?? stored[key];
      const next = { ...prev };
      if (to === from) delete next[key];
      else next[key] = { from, to };
      return next;
    });

  /** After a save of `sent`: what was typed meanwhile stays an edit, on top of what was saved. */
  const markSaved = (sent: Edits, saved: Partial<Fields>) =>
    setEdits((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(sent) as Field[]) {
        const now = prev[key]?.to;
        if (now === undefined || now === sent[key]!.to) delete next[key];
        else next[key] = { from: saved[key]!, to: now };
      }
      return next;
    });

  return { edits, values, change, markSaved };
}
