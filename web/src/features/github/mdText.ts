// Markdown preprocessing for text written in Jira and GitHub, which both render every newline
// inside a paragraph as a line break.
const blockStart = /^\s*([-*+] |\d+[.)] |#|>|\||```|~~~|<)/;

/**
 * Ends each line that continues a paragraph with two spaces, so markdown keeps the break. Skips
 * code fences, lists, tables and headings.
 */
export function hardBreaks(md: string) {
  let fence = false;
  const lines = md.split("\n");
  const plain = (text?: string) => !!text && text.trim() !== "" && !blockStart.test(text);
  return lines
    .map((line, i) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fence = !fence;
        return line;
      }
      return !fence && plain(line) && plain(lines[i + 1]) && !line.endsWith("  ")
        ? line + "  "
        : line;
    })
    .join("\n");
}

// The GitHub shortcodes bots and templates actually use; anything else stays as written.
const SHORTCODES: Record<string, string> = {
  white_check_mark: "✅",
  heavy_check_mark: "✔️",
  x: "❌",
  warning: "⚠️",
  rocket: "🚀",
  tada: "🎉",
  bug: "🐛",
  sparkles: "✨",
  memo: "📝",
  red_circle: "🔴",
  green_circle: "🟢",
  yellow_circle: "🟡",
  white_circle: "⚪",
  large_blue_circle: "🔵",
  fire: "🔥",
  eyes: "👀",
  "+1": "👍",
  "-1": "👎",
  thumbsup: "👍",
  thumbsdown: "👎",
  lock: "🔒",
  zap: "⚡",
  hammer: "🔨",
  wrench: "🔧",
  recycle: "♻️",
  art: "🎨",
  boom: "💥",
  no_entry: "⛔",
  information_source: "ℹ️",
};

/** Replaces GitHub emoji shortcodes such as :white_check_mark: outside code. */
export function ghEmoji(md: string) {
  return md
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2 ? part : part.replace(/:([a-z0-9_+-]+):/g, (text, value) => SHORTCODES[value] ?? text),
    )
    .join("");
}
