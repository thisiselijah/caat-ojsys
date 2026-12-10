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
