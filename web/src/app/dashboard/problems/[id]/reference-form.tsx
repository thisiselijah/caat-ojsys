"use client";

import dynamic from "next/dynamic";
import { useActionState, useState } from "react";
import { messageClass, primaryButtonClass } from "@/components/form-styles";
import { DEFAULT_LANGUAGE, getLanguage, isLanguageId, languages, type LanguageId } from "@/lib/languages";
import type { ReferenceFormState } from "../actions";

const SourceEditor = dynamic(() => import("@/components/source-editor").then((m) => m.SourceEditor), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-zinc-500">載入編輯器…</div>
  ),
});

/** Staff-only reference answer for a problem (one per problem). */
export function ReferenceForm({
  action,
  initialLanguage,
  initialCode,
}: {
  action: (prev: ReferenceFormState, formData: FormData) => Promise<ReferenceFormState>;
  initialLanguage: LanguageId | null;
  initialCode: string | null;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [language, setLanguage] = useState<LanguageId>(initialLanguage ?? DEFAULT_LANGUAGE);
  const [code, setCode] = useState(initialCode ?? getLanguage(initialLanguage ?? DEFAULT_LANGUAGE).template);
  // Unsaved = differs from what's stored, or (nothing stored yet) from the untouched template.
  const dirty = initialLanguage
    ? language !== initialLanguage || code !== initialCode
    : code !== getLanguage(language).template;

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-zinc-500">語言</span>
          <select
            name="language"
            value={language}
            onChange={(e) => {
              if (!isLanguageId(e.target.value)) return;
              // Swap in the new language's template only if nothing was written yet.
              if (code === getLanguage(language).template) setCode(getLanguage(e.target.value).template);
              setLanguage(e.target.value);
            }}
            className="rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
          >
            {languages.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        {dirty && <span className="text-xs text-amber-600 dark:text-amber-400">尚未儲存</span>}
      </div>
      <div className="h-[360px] overflow-hidden rounded-lg border border-zinc-300 text-sm dark:border-zinc-700">
        <SourceEditor language={language} value={code} onChange={setCode} />
      </div>
      <input type="hidden" name="code" value={code} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "儲存中…" : "儲存參考解答"}
        </button>
        {state && (
          <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
