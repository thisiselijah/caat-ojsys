// localStorage keys of the code editor's drafts. Usable in client components.
//
// A draft belongs to an account, a problem, a language and a kind of problem (a
// whole program is no draft for a function problem, and the other way round).
// Keyed by account so that on a shared computer nobody opens a problem and finds
// the previous student's code. The account is URI-encoded, so it can't contain
// the ":" that separates the parts: different drafts never share a key
// (e2e/draft-key.test.mjs).

export const DRAFT_PREFIX = "oj:draft2:";
/** Drafts from before they were per account: anyone's. Removed, never read. */
export const LEGACY_DRAFT_PREFIX = "oj:draft:";

export function draftKey(owner: string, problemId: number, lang: string, isFunction: boolean): string {
  return `${DRAFT_PREFIX}${encodeURIComponent(owner)}:${problemId}:${lang}${isFunction ? ":function" : ""}`;
}

/** The student's own test cases for a problem, in any language: cleared with the drafts. */
export function casesKey(owner: string, problemId: number): string {
  return `${DRAFT_PREFIX}${encodeURIComponent(owner)}:${problemId}:cases`; // no language is called that
}

/**
 * Removes every code draft in this browser, any account's: at logout, and whenever
 * the login screen shows (after a logout, an idle logout or an expired session), so
 * that the next person at a shared computer can't read them, devtools included.
 */
export function clearDrafts(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(DRAFT_PREFIX) || key?.startsWith(LEGACY_DRAFT_PREFIX)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // Storage blocked: then nothing was saved either.
  }
}
