import {
  Bold,
  Code,
  Italic,
  List,
  ListOrdered,
  SquareCode,
  Strikethrough,
  TextQuote,
} from "lucide-react";

export const FORMATS: {
  label: string;
  icon: typeof Bold;
  keys?: string;
  wrap?: [string, string];
  line?: (i: number) => string;
}[] = [
  { label: "Bold", icon: Bold, keys: "Ctrl B", wrap: ["*", "*"] },
  { label: "Italic", icon: Italic, keys: "Ctrl I", wrap: ["_", "_"] },
  { label: "Strikethrough", icon: Strikethrough, keys: "Ctrl Shift X", wrap: ["~", "~"] },
  { label: "Bulleted list", icon: List, line: () => "• " },
  { label: "Numbered list", icon: ListOrdered, line: (i) => `${i + 1}. ` },
  { label: "Quote", icon: TextQuote, line: () => "> " },
  { label: "Code", icon: Code, wrap: ["`", "`"] },
  { label: "Code block", icon: SquareCode, wrap: ["```\n", "\n```"] },
];
export type Format = (typeof FORMATS)[number];
/**
 * Applies a toolbar format to the selection: wraps it (bold, code) or prefixes its lines (lists,
 * quote).
 */
export function applyFormat(text: string, el: HTMLTextAreaElement, data: Format) {
  const selectionStartItem = el.selectionStart,
    selectionEndItem = el.selectionEnd;
  if (data.wrap)
    return {
      next:
        text.slice(0, selectionStartItem) +
        data.wrap[0] +
        text.slice(selectionStartItem, selectionEndItem) +
        data.wrap[1] +
        text.slice(selectionEndItem),
      from: selectionStartItem + data.wrap[0].length,
      to: selectionEndItem + data.wrap[0].length,
    };
  const start = text.lastIndexOf("\n", selectionStartItem - 1) + 1;
  const block = text
    .slice(start, selectionEndItem)
    .split("\n")
    .map((text, i) => data.line!(i) + text)
    .join("\n");
  return {
    next: text.slice(0, start) + block + text.slice(selectionEndItem),
    from: start + block.length,
    to: start + block.length,
  };
}
/** Ctrl+B / Ctrl+I / Ctrl+Shift+X, like Slack. */
export const formatKey = (event: React.KeyboardEvent) => {
  if (!(event.ctrlKey || event.metaKey)) return undefined;
  const toLowerCaseItem = event.key.toLowerCase();
  return toLowerCaseItem === "b"
    ? FORMATS[0]
    : toLowerCaseItem === "i"
      ? FORMATS[1]
      : toLowerCaseItem === "x" && event.shiftKey
        ? FORMATS[2]
        : undefined;
};
