import { getCurrentUser } from "@/lib/auth";
import { cachedSvg, darkSvg, renderTikz, savedTikzSource } from "@/lib/tikz";

/**
 * GET /tikz/<id>.svg, and <id>-dark.svg for dark mode: a TikZ figure of the Markdown
 * (src/lib/tikz.ts), to anyone signed in. One that isn't in the cache is drawn again if
 * a saved text has it, else 404 (an unsaved preview's: src/components/tikz-figure.tsx
 * then asks for it to be drawn).
 *
 * Shown through <img>, where an SVG runs nothing; opened on its own, the CSP sandboxes
 * it and lets nothing load or run.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const [, id, dark] = /^([0-9a-f]{64})(-dark)?\.svg$/.exec(file) ?? [];
  if (!id) return notFound();
  if (!(await getCurrentUser())) return new Response("請先登入", { status: 401, headers: { "cache-control": "no-store" } });

  let svg = await cachedSvg(id);
  if (!svg) {
    const source = await savedTikzSource(id);
    if (source && (await renderTikz(source)).ok) svg = await cachedSvg(id);
  }
  if (!svg) return notFound();
  return new Response(dark ? darkSvg(svg.toString("utf8")) : new Uint8Array(svg), {
    headers: {
      "content-type": "image/svg+xml",
      // The address is the figure's hash: it never changes.
      "cache-control": "private, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "x-content-type-options": "nosniff",
    },
  });
}

const notFound = () => new Response("找不到這張圖", { status: 404, headers: { "cache-control": "no-store" } });
