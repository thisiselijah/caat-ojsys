"use client";

import { useMemo, useSyncExternalStore } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { cpp } from "@codemirror/lang-cpp";
import { indentUnit } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { getLanguage, type LanguageId } from "@/lib/languages";

// One entry per supported language (see src/lib/languages.ts). Python has no
// highlighting yet: @codemirror/lang-python isn't installed, so it's plain text.
const languageExtensions: Record<LanguageId, () => Extension> = { cpp, c: cpp, python: () => [] };
const languageExtension = (lang: LanguageId) => languageExtensions[lang]();

/** Follows the OS light/dark setting, like the rest of the site. */
function usePrefersDark(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
    () => false,
  );
}

/**
 * Controlled CodeMirror editor with syntax highlighting for our languages,
 * 4-space indentation and a theme that follows dark mode. Needs the DOM:
 * load it through next/dynamic with ssr: false.
 */
export function SourceEditor({
  language,
  value,
  onChange,
  readOnly = false,
  height = "100%",
  className = "h-full",
}: {
  language: LanguageId;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  height?: string;
  className?: string;
}) {
  const dark = usePrefersDark();
  const extensions = useMemo(() => [languageExtension(language), indentUnit.of("    ")], [language]);

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      readOnly={readOnly}
      extensions={extensions}
      theme={dark ? oneDark : "light"}
      height={height}
      className={className}
      basicSetup={{ tabSize: 4 }}
      aria-label={`${getLanguage(language).label} 程式碼`}
    />
  );
}
