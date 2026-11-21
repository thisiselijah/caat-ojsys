"use client";

import { useMemo, useSyncExternalStore } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";
import { indentUnit } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import { getLanguage, type LanguageId } from "@/lib/languages";

function languageExtension(lang: LanguageId) {
  switch (lang) {
    case "c":
    case "cpp":
      return cpp();
    case "python":
      return python();
    case "java":
      return java();
  }
}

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
  height = "100%",
  className = "h-full",
}: {
  language: LanguageId;
  value: string;
  onChange: (value: string) => void;
  height?: string;
  className?: string;
}) {
  const dark = usePrefersDark();
  const extensions = useMemo(() => [languageExtension(language), indentUnit.of("    ")], [language]);

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme={dark ? oneDark : "light"}
      height={height}
      className={className}
      basicSetup={{ tabSize: 4 }}
      aria-label={`${getLanguage(language).label} 程式碼`}
    />
  );
}
