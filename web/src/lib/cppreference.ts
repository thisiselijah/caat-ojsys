import "server-only";
import { existsSync } from "node:fs";
import path from "node:path";
import type { LanguageId } from "@/lib/languages";

/** Each language's front page in the offline cppreference (scripts/cppreference.ts). */
const LINKS: Partial<Record<LanguageId, string>> = { cpp: "/cppreference/en/cpp.html", c: "/cppreference/en/c.html" };

/**
 * Links to the reference, when its pages are installed (npm run cppreference; deploy.sh
 * runs it). Without them, none: no link to a missing page. Checked on each render, so
 * installing them needs no restart.
 */
export function referenceLinks(): Partial<Record<LanguageId, string>> {
  // The marker the script writes last. A literal path: built from a variable, the
  // bundler would trace all 27,000 files under public/cppreference.
  return existsSync(path.join(process.cwd(), "public/cppreference/VERSION")) ? LINKS : {};
}
