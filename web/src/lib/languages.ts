// Languages students can submit in. The ids match the planned `language` enum
// for submissions (see README), so drafts and submissions share them.

export const languages = [
  {
    id: "c",
    label: "C",
    template: `#include <stdio.h>

int main(void) {

    return 0;
}
`,
  },
  {
    id: "cpp",
    label: "C++",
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
    id: "python",
    label: "Python 3",
    template: `import sys


def main():
    data = sys.stdin.read().split()


if __name__ == "__main__":
    main()
`,
  },
  {
    id: "java",
    label: "Java",
    // The judge compiles Main.java, so the public class must be Main.
    template: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));

    }
}
`,
  },
] as const;

export type LanguageId = (typeof languages)[number]["id"];

export const DEFAULT_LANGUAGE: LanguageId = "cpp";

export function isLanguageId(value: unknown): value is LanguageId {
  return languages.some((l) => l.id === value);
}

export function getLanguage(id: LanguageId) {
  return languages.find((l) => l.id === id)!;
}

/** Max source size accepted for a submission (bytes, UTF-8). */
export const MAX_SOURCE_BYTES = 64 * 1024;
