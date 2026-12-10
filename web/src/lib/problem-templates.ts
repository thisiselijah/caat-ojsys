import type { ProblemMode } from "@/db/schema";
import { DEFAULT_LANGUAGE, getLanguage } from "@/lib/languages";

// What a new function problem starts with, for the staff to change. The worker
// force-includes <bits/stdc++.h> and `using namespace std`, so neither needs headers.
export const STARTER_EXAMPLE = `class Solution {
public:
    vector<int> solve(vector<int>& nums) {
        // 在這裡寫你的解法
        return {};
    }
};
`;

export const DRIVER_EXAMPLE = `#include "solution.cpp"

// 從 stdin 讀測資、呼叫學生的函式、把答案印到 stdout
int main() {
    int n;
    cin >> n;
    vector<int> nums(n);
    for (int& x : nums) cin >> x;

    for (int x : Solution().solve(nums)) cout << x << ' ';
    cout << '\\n';
}
`;

/** The file name is fixed by the worker (worker/src/judge.rs). */
export const INCLUDES_SOLUTION = /^[ \t]*#[ \t]*include[ \t]*"solution\.cpp"/m;

/** What a student's editor starts with. */
export function studentTemplate(mode: ProblemMode, starterCode: string | null): string {
  return mode === "function" && starterCode !== null ? starterCode : getLanguage(DEFAULT_LANGUAGE).template;
}
