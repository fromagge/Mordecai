import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/util";
import ProductCards, { parseProducts } from "./ProductCards";
import SortableTable from "./SortableTable";
import Chart, { parseChart } from "./Chart";
import RecipeCard, { parseRecipe } from "./RecipeCard";

const plugins = {
  remark: [remarkGfm],
  rehype: [[rehypeHighlight, { detect: false, ignoreMissing: true }]] as any,
};

const hastText = (valueItem: any): string =>
  valueItem?.type === "text" ? valueItem.value : (valueItem?.children ?? []).map(hastText).join("");

// Plain blocks (no language: drafts, messages, output) wrap so nothing is cut off;
// code keeps its lines and scrolls.
function CodeBlock({ node, children }: { node?: any; children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const code = node?.children?.find((value: any) => value.tagName === "code");
  const products = (code?.properties?.className ?? []).includes("language-products")
    ? parseProducts(hastText(code))
    : null;
  const recipe = (code?.properties?.className ?? []).includes("language-recipe")
    ? parseRecipe(hastText(code))
    : null;
  const isChart = (code?.properties?.className ?? []).includes("language-chart");
  const chart = isChart ? parseChart(hastText(code)) : null;
  const lang = (code?.properties?.className ?? []).some(
    (text: string) =>
      text.startsWith("language-") && text !== "language-text" && text !== "language-plaintext",
  );
  const copy = () =>
    navigator.clipboard?.writeText(hastText(code ?? node).replace(/\n$/, "")).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      },
      () => {},
    );
  if (products) return <ProductCards products={products} />;
  if (chart) return <Chart spec={chart} />;
  if (recipe) return <RecipeCard recipe={recipe} />;
  return (
    <div className="not-prose group/code relative my-2">
      <pre
        className={cn(
          "rounded-lg border border-white/[0.07] bg-black/30 p-3 pr-10 font-mono text-xs " +
            "leading-5 text-ink",
          lang ? "overflow-x-auto" : "whitespace-pre-wrap break-words",
        )}
      >
        {/* Line numbers, shown only where a theme asks for them (Jira's code blocks). */}
        <span aria-hidden className="md-gutter">
          {Array.from(
            {
              length: hastText(code ?? node)
                .replace(/\n$/, "")
                .split("\n").length,
            },
            (_, i) => i + 1,
          ).join("\n")}
        </span>
        {children}
      </pre>
      <button
        type="button"
        aria-label="Copy"
        title="Copy"
        onClick={copy}
        className={
          "icon-btn absolute right-1.5 top-1.5 h-7 w-7 bg-black/40 opacity-0 transition-opacity " +
          "group-hover/code:opacity-100 focus:opacity-100 [@media(pointer:coarse)]:opacity-100"
        }
      >
        {copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
      </button>
      {isChart && <p className="mt-1 text-2xs text-warn">Chart could not be drawn</p>}
    </div>
  );
}

export default function MarkdownImpl({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={plugins.remark}
      rehypePlugins={plugins.rehype}
      components={{
        a: ({ children, href }) => (
          <a href={href} target="_blank" rel="noreferrer" className="break-words">
            {children}
          </a>
        ),
        pre: CodeBlock,
        code: ({ className, children }) =>
          className ? (
            <code className={className}>{children}</code>
          ) : (
            <code
              className={
                "break-words rounded-[4px] bg-white/[0.07] px-1 py-px font-mono text-[0.92em] " +
                "font-normal text-ink before:content-none after:content-none " +
                "[pre_&]:rounded-none " +
                "[pre_&]:bg-transparent [pre_&]:p-0 [pre_&]:text-[1em]"
              }
            >
              {children}
            </code>
          ),
        img: ({ src, alt, title }) => {
          // GitHub's <img width align> survives as a "gh:width:align" title (see GhMarkdown).
          const gh = title?.match(/^gh:(\d*)(%|px)?:(left|right|)$/);
          return (
            <img
              src={src}
              alt={alt ?? ""}
              title={gh ? undefined : title}
              loading="lazy"
              style={
                gh
                  ? {
                      width: gh[1]
                        ? gh[2] === "%"
                          ? `${gh[1]}%`
                          : `${Number(gh[1]) / 16}rem`
                        : undefined,
                      float: (gh[3] || undefined) as "left" | "right" | undefined,
                    }
                  : undefined
              }
            />
          );
        },
        table: ({ node, children }) => <SortableTable node={node}>{children}</SortableTable>,
      }}
    >
      {text}
    </ReactMarkdown>
  );
}
