import type { ProblemMode } from "@/db/schema";
import { DEFAULT_LANGUAGE, getLanguage, type LanguageId } from "@/lib/languages";

/**
 * Function problems, per language: how the hidden driver takes in the student's
 * solution (the file name is fixed by the worker, worker/src/judge.rs), and what a
 * new language starts with, for the staff to change. The examples all solve the same
 * thing, so one set of test data fits them all.
 */
export const functionLanguages: Record<
  LanguageId,
  { solution: string; includes: RegExp; includeLine: string; prelude: string; starter: string; driver: string }
> = {
  cpp: {
    solution: "solution.cpp",
    includes: /^[ \t]*#[ \t]*include[ \t]*"solution\.cpp"/m,
    includeLine: '#include "solution.cpp"',
    prelude: "已自動引入 bits/stdc++.h 與 namespace std。",
    starter: `class Solution {
public:
    vector<int> solve(vector<int>& nums) {
        // Write your solution here
        return {};
    }
};
`,
    driver: `#include "solution.cpp"

// Read testcases from stdin, call the student's function and output the returned values to stdout
int main() {
    int n;
    cin >> n;
    vector<int> nums(n);
    for (int& x : nums) cin >> x;

    for (int x : Solution().solve(nums)) cout << x << ' ';
    cout << '\\n';
}
`,
  },
  c: {
    solution: "solution.c",
    includes: /^[ \t]*#[ \t]*include[ \t]*"solution\.c"/m,
    includeLine: '#include "solution.c"',
    prelude: "已自動引入 stdio.h、stdlib.h、string.h、math.h、stdbool.h、stdint.h、limits.h、ctype.h。",
    starter: `// 回傳的陣列請用 malloc 配置，長度寫進 *returnSize
int* solve(int* nums, int n, int* returnSize) {
    // 在這裡寫你的解法
    *returnSize = 0;
    return NULL;
}
`,
    driver: `#include "solution.c"

// 從 stdin 讀測資、呼叫學生的函式、把答案印到 stdout
int main(void) {
    int n;
    if (scanf("%d", &n) != 1) return 0;
    int* nums = malloc(sizeof(int) * (n > 0 ? n : 1));
    for (int i = 0; i < n; i++) scanf("%d", &nums[i]);

    int size = 0;
    int* answer = solve(nums, n, &size);
    for (int i = 0; i < size; i++) printf("%d ", answer[i]);
    printf("\\n");
    free(answer);
    free(nums);
    return 0;
}
`,
  },
  python: {
    solution: "solution.py",
    includes: /^[ \t]*(from[ \t]+solution[ \t]+import\b|import[ \t]+solution\b)/m,
    includeLine: "from solution import *",
    prelude: "學生程式是 solution.py，Judge main 是 main.py。",
    starter: `class Solution:
    def solve(self, nums: list[int]) -> list[int]:
        # 在這裡寫你的解法
        return []
`,
    driver: `import sys

from solution import *

# 從 stdin 讀測資、呼叫學生的函式、把答案印到 stdout
data = sys.stdin.read().split()
n = int(data[0])
nums = [int(x) for x in data[1 : 1 + n]]
print(*Solution().solve(nums))
`,
  },
};

/** What a student's editor starts with: the starter of a function problem, else the language's template. */
export function studentTemplate(mode: ProblemMode, starterCode: string | null, language: LanguageId = DEFAULT_LANGUAGE): string {
  return mode === "function" && starterCode !== null ? starterCode : getLanguage(language).template;
}
