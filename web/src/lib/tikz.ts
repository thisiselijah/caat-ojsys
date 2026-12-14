import "server-only";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { like } from "drizzle-orm";
import type { Code } from "mdast";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { db } from "@/db";
import { announcements, assignments, problems } from "@/db/schema";
import { TIKZ_FIGURES_MAX, TIKZ_SOURCE_MAX, tikzId, tikzSource } from "./tikz-id";

// TikZ figures in the Markdown: a ```tikz block is drawn by the tikz container (tikz/)
// into an SVG, kept in TIKZ_CACHE_DIR as <id>.svg and served at /tikz/<id>.svg
// (src/app/tikz/[file]/route.ts). The Markdown is what is kept: the SVGs are only a
// cache, so they need no backup, and one that is missing is drawn again when asked for.
//
// Who may have TeX run: staff, for anything (the preview, src/app/actions/tikz.ts),
// and anybody for a figure of a saved statement, announcement or description.

// Not 5060: fetch refuses ports of other protocols (that one is SIP's) as "bad port".
const TIKZ_URL = (process.env.TIKZ_URL || "http://127.0.0.1:5070").replace(/\/+$/, "");
const CACHE_DIR = process.env.TIKZ_CACHE_DIR || path.join(process.cwd(), ".tikz-cache");
/** The container's own limit is 20 s of TeX; this covers waiting for its slot as well. */
const RENDER_TIMEOUT_MS = 40_000;
/** Runs sent at once: the container takes 2, and says it's busy beyond. */
const AT_ONCE = 2;
/** How long the list of saved figures is trusted, for figures missing from the cache. */
const SAVED_TTL_MS = 30_000;

export type Rendered = { ok: true } | { ok: false; error: string };

/** The ```tikz blocks of a Markdown text, parsed as src/components/markdown.tsx parses it. */
export function tikzBlocks(markdown: string): string[] {
  if (!markdown.includes("tikz")) return [];
  const tree = unified().use(remarkParse).use(remarkGfm).use(remarkMath).parse(markdown);
  const blocks: string[] = [];
  visit(tree, "code", (node: Code) => {
    if (node.lang === "tikz") blocks.push(tikzSource(node.value));
  });
  return blocks;
}

const svgPath = (id: string) => path.join(CACHE_DIR, `${id}.svg`);

export async function cachedSvg(id: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(svgPath(id));
  } catch {
    return null;
  }
}

/**
 * The figure for dark mode: every colour's lightness turned around (HSL), its hue kept,
 * so black lines turn light and a light fill dark; coloured lines and letters are kept
 * fairly light, to stand out from the dark page. TeX writes colours as #rgb or #rrggbb
 * in attributes, and leaves black to the default fill, set here on the root.
 */
export function darkSvg(svg: string): string {
  // The root's fill last: the colours already turned must not be turned again.
  return svg
    .replace(
      /\b(fill|stroke|stop-color|flood-color|color)='#([0-9a-f]{3}|[0-9a-f]{6})'/gi,
      (_, attr: string, hex: string) => `${attr}='${darkColor(hex)}'`,
    )
    .replace(/<svg\b/, `<svg fill='${darkColor("000")}'`);
}

function darkColor(hex: string): string {
  const full = hex.length === 3 ? hex.replace(/./g, (c) => c + c) : hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  let light = Math.min(0.9, Math.max(0.1, 1 - l));
  // A coloured line or letter stays light enough to read; a pale fill turns dark.
  if (s > 0.2 && l < 0.75) light = Math.max(light, 0.72);
  // HSL back to RGB.
  const c = (1 - Math.abs(2 * light - 1)) * s;
  const x = c * (1 - Math.abs((((h % 6) + 6) % 6) % 2 - 1));
  const m = light - c / 2;
  const sector = Math.floor((((h % 6) + 6) % 6));
  const [r1, g1, b1] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][sector];
  return `#${[r1, g1, b1].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * What an SVG from TeX never has unless someone put it there with \special: scripts,
 * event handlers, links out, embedded documents. Pictures are only shown through <img>,
 * where none of it runs, and served with a CSP that blocks it; this keeps it out of the
 * cache too.
 */
const UNSAFE_SVG =
  /<\s*(script|foreignObject|iframe|object|embed|image|a)\b|\son[a-z]+\s*=|javascript:|(?:xlink:)?href\s*=\s*["'](?!#)|url\(\s*["']?(?!#)|@import/i;

let running = 0;
const queue: (() => void)[] = [];
async function inSlot<T>(run: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((resolve) => queue.push(resolve));
  else running++;
  try {
    return await run();
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
}

/** TeX's "LINE: message", LINE 0 when it isn't in the figure, then its context. */
function texError(reply: string): string {
  const [first = "", ...context] = reply.trimEnd().split("\n");
  if (first.startsWith("timeout:")) return "超過 20 秒還沒畫完：可能是無窮迴圈，或圖太複雜";
  const m = /^(\d+): (.*)$/.exec(first);
  const line = m ? Number(m[1]) : 0;
  let message = m ? m[2] : first;
  if (/Unicode character/.test(message)) message += "（圖裡只能用英文、數字與數學式；中文請寫在圖外）";
  const where = line > 0 ? `第 ${line} 行：` : "";
  const shown = context.filter((l) => l.trim() !== "").slice(0, 2);
  return `${where}${message}${shown.length ? `\n${shown.join("\n")}` : ""}`;
}

const inflight = new Map<string, Promise<Rendered>>();

/** Draws a figure into the cache, unless it is there. One run per figure at a time. */
export function renderTikz(code: string): Promise<Rendered> {
  const source = tikzSource(code);
  if (source.length > TIKZ_SOURCE_MAX) {
    return Promise.resolve({ ok: false, error: `一張圖最多 ${TIKZ_SOURCE_MAX.toLocaleString()} 字` });
  }
  const id = tikzId(source);
  const pending = inflight.get(id);
  if (pending) return pending;

  const result = (async (): Promise<Rendered> => {
    if (await cachedSvg(id)) return { ok: true };
    return inSlot(async () => {
      let res: Response;
      try {
        res = await fetch(`${TIKZ_URL}/cgi-bin/render`, {
          method: "POST",
          headers: { "content-type": "text/plain; charset=utf-8" },
          body: source,
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
        });
      } catch (err) {
        console.error("tikz: the tikz container did not answer", err);
        return { ok: false, error: "畫圖的服務沒有回應，請稍後再試；一直這樣請通知管理者（tikz 容器）" };
      }
      const body = await res.text();
      if (res.status === 422) return { ok: false, error: texError(body) };
      if (res.status === 503) return { ok: false, error: "畫圖的服務忙碌中，請稍後再試" };
      if (res.status !== 200) {
        console.error(`tikz: HTTP ${res.status}`, body.slice(0, 500));
        return { ok: false, error: `畫圖的服務出錯（HTTP ${res.status}）` };
      }
      if (UNSAFE_SVG.test(body)) return { ok: false, error: "圖裡不能有 script、連結或嵌入的內容" };

      // Written whole, then renamed: a reader never sees half a file.
      await fs.mkdir(CACHE_DIR, { recursive: true });
      const tmp = `${svgPath(id)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      await fs.writeFile(tmp, body);
      await fs.rename(tmp, svgPath(id));
      return { ok: true };
    });
  })().finally(() => inflight.delete(id));
  inflight.set(id, result);
  return result;
}

/**
 * Before saving Markdown: every figure in it can be drawn. Why not, in words for the
 * form, or null. Draws them into the cache meanwhile, so students find them there.
 */
export async function checkTikz(markdown: string): Promise<string | null> {
  const blocks = tikzBlocks(markdown);
  if (blocks.length > TIKZ_FIGURES_MAX) return `TikZ 圖最多 ${TIKZ_FIGURES_MAX} 張`;
  for (const [i, block] of blocks.entries()) {
    const rendered = await renderTikz(block);
    if (!rendered.ok) return `${blocks.length > 1 ? `第 ${i + 1} 張 ` : ""}TikZ 圖畫不出來：${rendered.error}`;
  }
  return null;
}

let saved: { at: number; figures: Map<string, string> } | null = null;
let loading: Promise<Map<string, string>> | null = null;

async function savedFigures(): Promise<Map<string, string>> {
  if (saved && Date.now() - saved.at < SAVED_TTL_MS) return saved.figures;
  loading ??= (async () => {
    const texts = await Promise.all([
      db.select({ md: problems.description }).from(problems).where(like(problems.description, "%tikz%")),
      db.select({ md: assignments.description }).from(assignments).where(like(assignments.description, "%tikz%")),
      db.select({ md: announcements.body }).from(announcements).where(like(announcements.body, "%tikz%")),
    ]);
    const figures = new Map<string, string>();
    for (const { md } of texts.flat()) for (const block of tikzBlocks(md)) figures.set(tikzId(block), block);
    saved = { at: Date.now(), figures };
    return figures;
  })().finally(() => (loading = null));
  return loading;
}

/** The source of a figure in a saved statement, announcement or description, or null. */
export async function savedTikzSource(id: string): Promise<string | null> {
  return (await savedFigures()).get(id) ?? null;
}
