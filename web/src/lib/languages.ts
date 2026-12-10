// Languages students can submit in. The ids match the `language` enum in the
// DB, so drafts, reference answers and submissions share them.
//
// The toolchains live in the sandbox image (worker/go-judge.Dockerfile); how each
// is compiled and run is in worker/src/judge.rs and, for 測試, src/lib/sample-test.ts.
// The DB enum also has `java`, not offered.
import type { ProblemMode } from "@/db/schema";

export const languages = [
  {
    id: "cpp",
    label: "C++17",
    toolchain: "GCC 14，-O2 -std=gnu++17",
    template: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    return 0;
}
`,
  },
  {
    id: "c",
    label: "C11",
    toolchain: "GCC 14，-O2 -std=gnu11 -lm",
    template: `#include <stdio.h>

int main(void) {

    return 0;
}
`,
  },
  {
    id: "python",
    label: "Python 3.12",
    toolchain: "CPython 3.12",
    template: `import sys


def main():
    data = sys.stdin.read().split()


main()
`,
  },
] as const;

export type LanguageId = (typeof languages)[number]["id"];

export const DEFAULT_LANGUAGE: LanguageId = "cpp";

export function isLanguageId(value: unknown): value is LanguageId {
  return languages.some((l) => l.id === value);
}

/** Function problems link the solution into a C++ driver: C++ only. */
export function languagesFor(mode: ProblemMode) {
  return mode === "function" ? languages.filter((l) => l.id === "cpp") : languages;
}

/** Why `lang` can't be used for a problem of this kind, or null. */
export function languageRefusal(mode: ProblemMode, lang: LanguageId): string | null {
  return languagesFor(mode).some((l) => l.id === lang) ? null : "函式題只能用 C++";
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

/** Every language offered, in the order they are listed. */
export const ALL_LANGUAGES: LanguageId[] = languages.map((l) => l.id);

/** Known ids only, once each, in the order of `languages`: for anything read from a form or the DB. */
export function sortLanguages(ids: readonly unknown[]): LanguageId[] {
  return ALL_LANGUAGES.filter((id) => ids.includes(id));
}

/** 「C11、C++17」 */
export function languageNames(ids: readonly string[]): string {
  return sortLanguages(ids).map((id) => getLanguage(id).label).join("、");
}
