"use client";

import { useMemo } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { cpp } from "@codemirror/lang-cpp";
import { indentUnit } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import { getLanguage, type LanguageId } from "@/lib/languages";
import { useIsDark } from "@/components/theme-toggle";

// One entry per supported language (see src/lib/languages.ts). Python has no
// highlighting yet: @codemirror/lang-python isn't installed, so it's plain text.
const languageExtensions: Record<LanguageId, () => Extension> = { cpp, c: cpp, python: () => [] };
const languageExtension = (lang: LanguageId) => languageExtensions[lang]();

/** The light theme on the page's ground and greys (globals.css), not CodeMirror's pure white. */
const lightTheme = EditorView.theme(
  {
    "&": { backgroundColor: "var(--background)", color: "var(--foreground)" },
    ".cm-gutters": {
      backgroundColor: "var(--color-zinc-50)",
      color: "var(--color-zinc-500)",
      borderRight: "1px solid var(--color-zinc-200)",
    },
  },
  { dark: false },
);


/**
 * Controlled CodeMirror editor with syntax highlighting for our languages,
 * 4-space indentation and a theme that follows the page (light or dark). Needs the DOM:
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
  const dark = useIsDark();
  const extensions = useMemo(() => [languageExtension(language), indentUnit.of("    ")], [language]);

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      readOnly={readOnly}
      extensions={extensions}
      theme={dark ? oneDark : lightTheme}
      height={height}
      className={className}
      basicSetup={{ tabSize: 4 }}
      aria-label={`${getLanguage(language).label} 程式碼`}
    />
  );
}
