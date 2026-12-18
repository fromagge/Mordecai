import { CircleAlert, Info, Lightbulb, MessageSquareWarning, TriangleAlert } from "lucide-react";
import Markdown from "@/components/ui/Markdown";
import { ghEmoji, hardBreaks } from "./mdText";

// GitHub comment bodies mix markdown with a little HTML (details/summary, code, links, images).
// Markdown here renders no raw HTML, so the HTML GitHub allows is turned into markdown, and
// <details> blocks become real collapsible elements, closed by default like on GitHub.

const decode = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
const attr = (tag: string, name: string) =>
  tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i"))?.[1] ??
  tag.match(new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, "i"))?.[1] ??
  "";

/**
 * Converts the inline HTML GitHub renders into markdown, leaving code spans and fences untouched.
 */
export function ghHtmlToMd(md: string) {
  return md
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/<br\s*\/?>/gi, "  \n")
            .replace(
              /<code>([\s\S]*?)<\/code>/gi,
              (_, value) => "`" + decode(value).replace(/`/g, "'") + "`",
            )
            .replace(/<(b|strong)>([\s\S]*?)<\/\1>/gi, "**$2**")
            .replace(/<(i|em)>([\s\S]*?)<\/\1>/gi, "*$2*")
            .replace(/<a\s[^>]*\/>/gi, "")
            .replace(/<a\s[^>]*>([\s\S]*?)<\/a>/gi, (tag, text) => {
              const href = attr(tag, "href");
              return href ? `[${text.trim() || href}](${href})` : text;
            })
            // Width and alignment ride along in the title, which MarkdownImpl reads back for "gh:"
            // titles.
            .replace(/<img\s[^>]*>/gi, (tag) => {
              const src = attr(tag, "src"),
                attrItem = attr(tag, "width"),
                al = attr(tag, "align");
              return src
                ? `![${attr(tag, "alt")}](${src}${attrItem || al ? ` "gh:${attrItem}:${al}"` : ""})`
                : "";
            })
            .replace(
              /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
              (_, value, valueItem) => `\n\n${"#".repeat(Number(value))} ${valueItem.trim()}\n\n`,
            )
            .replace(/<hr\s*\/?>/gi, "\n\n---\n\n")
            .replace(/<\/?p\b[^>]*>/gi, "\n\n")
            .replace(
              /<\/?(div|span|sub|sup|small|kbd|ins|u|center|font|picture|source|samp)\b[^>]*>/gi,
              "",
            ),
    )
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type Alert = "note" | "tip" | "important" | "warning" | "caution";
type Part =
  { md: string } | { summary: string; open: boolean; body: Part[] } | { alert: Alert; md: string };

/** Splits GitHub alerts ("> [!WARNING]" blockquotes) out of a markdown run. */
function splitAlerts(md: string): Part[] {
  const out: Part[] = [];
  const lines = md.split("\n");
  let buf: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const matchItem = lines[i].match(/^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i);
    if (!matchItem) {
      buf.push(lines[i]);
      continue;
    }
    if (buf.join("").trim()) out.push({ md: buf.join("\n") });
    buf = [];
    const body: string[] = [];
    while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1]))
      body.push(lines[++i].replace(/^\s*>\s?/, ""));
    out.push({ alert: matchItem[1].toLowerCase() as Alert, md: body.join("\n") });
  }
  if (buf.join("").trim()) out.push({ md: buf.join("\n") });
  return out;
}

/** Splits markdown into plain runs and (nested) <details> blocks. */
export function splitDetails(md: string): Part[] {
  const out: Part[] = [];
  const re = /<details(\s+open)?[^>]*>|<\/details>/gi;
  let depth = 0,
    start = 0,
    from = 0,
    open = false;
  for (let regExpExecArray: RegExpExecArray | null; (regExpExecArray = re.exec(md));) {
    if (regExpExecArray[0][1] !== "/") {
      if (depth++ === 0) {
        if (regExpExecArray.index > from)
          out.push(...splitAlerts(md.slice(from, regExpExecArray.index)));
        start = re.lastIndex;
        open = !!regExpExecArray[1];
      }
    } else if (depth > 0 && --depth === 0) {
      const inner = md.slice(start, regExpExecArray.index);
      const matchItem = inner.match(/^\s*<summary[^>]*>([\s\S]*?)<\/summary>/i);
      out.push({
        summary: matchItem ? matchItem[1] : "Details",
        open,
        body: splitDetails(matchItem ? inner.slice(matchItem[0].length) : inner),
      });
      from = re.lastIndex;
    }
  }
  if (from < md.length) out.push(...splitAlerts(md.slice(from)));
  return out.filter((part) => !("md" in part) || part.md.trim());
}

const prep = (md: string) => ghEmoji(hardBreaks(ghHtmlToMd(md)));
const ALERT = {
  note: ["Note", Info],
  tip: ["Tip", Lightbulb],
  important: ["Important", MessageSquareWarning],
  warning: ["Warning", TriangleAlert],
  caution: ["Caution", CircleAlert],
} as const;

function Parts({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((part, i) =>
        "alert" in part ? (
          (() => {
            const [title, Icon] = ALERT[part.alert];
            return (
              <div key={i} className="gh-alert" data-kind={part.alert}>
                <p className="gh-alert-title">
                  <Icon size={16} />
                  {title}
                </p>
                <Markdown text={prep(part.md)} />
              </div>
            );
          })()
        ) : "md" in part ? (
          <Markdown key={i} text={prep(part.md)} />
        ) : (
          <details key={i} open={part.open} className="gh-details">
            <summary>
              <Markdown text={prep(part.summary)} />
            </summary>
            <Parts parts={part.body} />
          </details>
        ),
      )}
    </>
  );
}

/** A GitHub comment body, rendered the way github.com shows it. */
export default function GhMarkdown({ text }: { text: string }) {
  return (
    <div className="gh-md">
      <Parts parts={splitDetails(text)} />
    </div>
  );
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
/** GitHub's relative times: "now", "5 minutes ago", "yesterday", then "on Sep 18" after a month. */
export function ghAgo(iso: string) {
  const parseItem = Date.parse(iso),
    count = (parseItem - Date.now()) / 1000,
    absItem = Math.abs(count);
  if (absItem < 45) return "now";
  if (absItem < 45 * 60) return rtf.format(Math.round(count / 60), "minute");
  if (absItem < 22 * 3600) return rtf.format(Math.round(count / 3600), "hour");
  if (absItem < 26 * 86400) return rtf.format(Math.round(count / 86400), "day");
  const date = new Date(parseItem);
  return (
    "on " +
    date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      ...(date.getFullYear() !== new Date().getFullYear() && { year: "numeric" }),
    })
  );
}
