// Languages students can submit in. The ids match the `language` enum in the
// DB, so drafts, reference answers and submissions share them.

// Only C++ for now: the judge image (worker/go-judge.Dockerfile) has just g++,
// and the worker compiles with `g++ -O2 -std=gnu++20`. The DB enum already
// has c / python / java for later.
export const languages = [
  {
    id: "cpp",
    label: "C++20",
    template: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    return 0;
}
`,
  },
] as const;

export type LanguageId = (typeof languages)[number]["id"];

export const DEFAULT_LANGUAGE: LanguageId = "cpp";

export function isLanguageId(value: unknown): value is LanguageId {
  return languages.some((l) => l.id === value);
}

/** Display name for any stored language value (the DB enum is wider than what we accept). */
export function languageLabel(id: string): string {
  return languages.find((l) => l.id === id)?.label ?? id;
}

export function getLanguage(id: LanguageId) {
  return languages.find((l) => l.id === id)!;
}

/** Max source size accepted for a submission (bytes, UTF-8). */
export const MAX_SOURCE_BYTES = 64 * 1024;
