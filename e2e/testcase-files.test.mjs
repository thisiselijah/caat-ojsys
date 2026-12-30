// 匯入檔案 (web/src/app/(workbench)/dashboard/problems/[id]/testcase-files.ts): which files
// make a case, and how they are cut into requests. Runs the real functions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { batches, chosenSubtask, pairFiles, suggestSubtask } from "../web/src/app/(workbench)/dashboard/problems/[id]/testcase-files.ts";

const MB = 1024 * 1024;
const f = (name, size = 1) => ({ name, size });
const pair = (...files) => pairFiles(files, 3 * MB).map((c) => [c.name, c.input?.name ?? null, c.output?.name ?? null, c.problem]);

test("pairs by name, .out or .ans, in natural order; an input alone has no answer yet", () => {
  assert.deepEqual(pair(f("10.in"), f("2.ans"), f("1.out"), f("2.in"), f("1.in"), f("10.OUT"), f("a.b.in")), [
    ["1", "1.in", "1.out", null],
    ["2", "2.in", "2.ans", null],
    ["10", "10.in", "10.OUT", null],
    ["a.b", "a.b.in", null, null],
  ]);
});

test("what can't be a case says why", () => {
  const problems = Object.fromEntries(pair(f("1.in"), f("1.out"), f("1.ans"), f("2.out"), f("3.in", 3 * MB + 1), f("4.in", 3 * MB), f("notes.txt")).map((c) => [c[0], c[3]]));
  assert.match(problems["1"], /檔名重複：1\.out、1\.ans/);
  assert.match(problems["2"], /沒有輸入檔/);
  assert.match(problems["3"], /「3\.in」超過 3 MB/);
  assert.equal(problems["4"], null);
  assert.match(problems["notes.txt"], /不是/);
});

test("batches keep the order and stay within the size", () => {
  const cases = [3, 3, 1, 6, 0, 2, 5].map((mb, i) => ({ i, input: { size: mb * MB }, output: null }));
  assert.deepEqual(batches(cases, 6 * MB).map((b) => b.map((c) => c.i)), [[0, 1], [2], [3, 4], [5], [6]]);
  assert.deepEqual(batches([], 6), []);
});

test("the subtask a name suggests: a number, or one that is there", () => {
  const all = (names, existing = []) => names.map((n) => suggestSubtask(n, existing));
  assert.deepEqual(all(["1-2", "10-1", "1", "test-1", "1-a-2", "-1", "1-"]), ["1", "10", "", "", "", "", ""]);
  assert.deepEqual(all(["test-1", "1-a-2", "other-1"], ["test", "1-a"]), ["test", "1-a", ""]);
});

test("the subtask of a case: typed for it, else the one for all, else what its name suggests", () => {
  const pick = (typed, forAll, name = "1-2") => chosenSubtask(name, typed, forAll, ["a"]);
  assert.equal(pick(undefined, ""), "1");
  assert.equal(pick(undefined, "  "), "1", "blank is not set");
  assert.equal(pick(undefined, " a "), "a");
  assert.equal(pick(undefined, "a", "x"), "a");
  assert.equal(pick("b", "a"), "b");
  assert.equal(pick("", "a"), "", "cleared by hand: in none");
});
