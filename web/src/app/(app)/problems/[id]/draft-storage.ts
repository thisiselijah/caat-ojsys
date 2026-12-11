import { LEGACY_DRAFT_PREFIX } from "@/lib/draft-key";

// Drafts live in this browser only (per account, problem, kind of problem and language:
// src/lib/draft-key.ts), so a refresh or switching languages doesn't lose work. Storage
// can be unavailable (private mode, blocked site data): every access is guarded, and
// losing a draft is never fatal.

/** The language last chosen, on any problem. */
export const LANG_KEY = "oj:lang";

export function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {}
}

/** Drafts saved before they were per account could be anyone's: drop them. */
export function removeLegacyDrafts() {
  try {
    const legacy: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(LEGACY_DRAFT_PREFIX)) legacy.push(key);
    }
    for (const key of legacy) localStorage.removeItem(key);
  } catch {}
}
