import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";
import { TikzFigure } from "@/components/tikz-figure";

const components: Components = {
  // A ```tikz block is a figure (src/lib/tikz.ts); any other code block stays one.
  pre({ node, children, ...props }) {
    const code = node?.children[0];
    if (code?.type === "element" && code.tagName === "code") {
      const classes = code.properties.className;
      if (Array.isArray(classes) && classes.includes("language-tikz")) {
        return <TikzFigure source={code.children.map((c) => (c.type === "text" ? c.value : "")).join("")} />;
      }
    }
    return <pre {...props}>{children}</pre>;
  },
};

/**
 * Renders problem statements / descriptions: GitHub-flavored Markdown (tables,
 * strikethrough, task lists) and TeX math ($...$ inline; a block needs $$ on lines
 * of its own, since remark-math 6 reads $$...$$ within one line as inline math).
 * A ```tikz block is drawn as a figure (src/lib/tikz.ts). Raw HTML in the source is NOT
 * rendered (react-markdown escapes it), so statements can't inject scripts.
 */
export function Markdown({ children }: { children: string }) {
  return (
    <div
      className={
        "prose prose-zinc max-w-none dark:prose-invert prose-pre:bg-zinc-900 prose-pre:text-zinc-100 " +
        // Typography wraps inline code in literal backticks by default; use a subtle background instead.
        "prose-code:rounded prose-code:bg-zinc-100 prose-code:px-1 prose-code:py-0.5 prose-code:font-normal " +
        "prose-code:before:content-none prose-code:after:content-none dark:prose-code:bg-zinc-800 " +
        // ...but not for code blocks, which already sit on the dark <pre>.
        "[&_pre_code]:bg-transparent [&_pre_code]:p-0 dark:[&_pre_code]:bg-transparent"
      }
    >
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
