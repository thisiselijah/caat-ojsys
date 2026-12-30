// Draft keys (web/src/lib/draft-key.ts): different drafts never share a key, and
// none looks like a draft from before they were per account. Runs the real function.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DRAFT_PREFIX, LEGACY_DRAFT_PREFIX, casesKey, clearDrafts, draftKey } from "../web/src/lib/draft-key.ts";

const owners = ["S001", "s001", "a:1", "a", "1:cpp", "a:1:cpp", "x%3Ay", "x:y", "學生", "ta1", "teacher", " ", "a/b?c#d", ":", "::"];
const problems = [1, 2, 12, 123];
const langs = ["c", "cpp", "python", "java"];

test("every (owner, problem, language, kind) has its own key", () => {
  const seen = new Map();
  for (const o of owners) for (const p of problems) for (const l of langs) for (const f of [false, true]) {
    const key = draftKey(o, p, l, f);
    const draft = JSON.stringify([o, p, l, f]);
    assert.equal(seen.get(key) ?? draft, draft, `${key} is shared`);
    seen.set(key, draft);
    assert.ok(key.startsWith(DRAFT_PREFIX) && !key.startsWith(LEGACY_DRAFT_PREFIX), key);
  }
  assert.equal(seen.size, owners.length * problems.length * langs.length * 2);
  // Nor do the student's own test cases.
  for (const o of owners) for (const p of problems) {
    const key = casesKey(o, p);
    assert.ok(!seen.has(key) && key.startsWith(DRAFT_PREFIX), key);
    seen.set(key, "cases");
  }
});

test("logging out clears every account's drafts on this computer, and nothing else", () => {
  const store = new Map([
    [draftKey("S001", 1, "cpp", false), "mine"],
    [draftKey("S002", 7, "python", false), "the previous student's"],
    [draftKey("S001", 2, "cpp", true), "a function problem"],
    [casesKey("S002", 7), "[]"],
    [`${LEGACY_DRAFT_PREFIX}3:cpp`, "from before drafts were per account"],
    ["oj:lang", "cpp"],
    ["theme", "dark"],
    ["oj:split:statement", "40"],
    ["oj:last-activity", "1"],
  ]);
  globalThis.localStorage = {
    get length() { return store.size; },
    key: (i) => [...store.keys()][i] ?? null,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    clearDrafts();
    assert.deepEqual([...store.keys()].sort(), ["oj:lang", "oj:last-activity", "oj:split:statement", "theme"]);
    // Storage blocked (private mode): no error.
    globalThis.localStorage = { get length() { throw new Error("blocked"); } };
    clearDrafts();
  } finally {
    delete globalThis.localStorage;
  }
});
