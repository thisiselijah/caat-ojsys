// Draft keys (web/src/lib/draft-key.ts): different drafts never share a key, and
// none looks like a draft from before they were per account. Runs the real function.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DRAFT_PREFIX, LEGACY_DRAFT_PREFIX, draftKey } from "../web/src/lib/draft-key.ts";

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
});
