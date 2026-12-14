import { sha256Hex } from "./sha256";

// What the browser and the server share about TikZ figures (src/lib/tikz.ts): a
// figure is a ```tikz block of the Markdown, its picture /tikz/<id>.svg.

/**
 * Part of every id: raise it when tikz/preamble.tex or the TikZ image changes how
 * figures come out, and each is drawn again the next time it is asked for.
 */
export const TIKZ_VERSION = 1;
/** Characters of one figure, and figures in one statement, announcement or description. */
export const TIKZ_SOURCE_MAX = 20_000;
export const TIKZ_FIGURES_MAX = 20;

/** As it is drawn: Markdown hands the code over with a newline at the end, the parser without. */
export function tikzSource(code: string): string {
  return code.replace(/\s+$/, "");
}

export function tikzId(code: string): string {
  return sha256Hex(`tikz ${TIKZ_VERSION}\n${tikzSource(code)}`);
}
