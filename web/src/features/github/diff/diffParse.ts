import hljs from "highlight.js/lib/common";
import { escapeHtml } from "@/lib/format/html";

export interface PrFile {
  path: string;
  previous_path?: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
  omitted?: boolean;
}
export interface DiffComment {
  author: { login: string };
  body: string;
  createdAt: string;
  url: string;
}
export interface DiffThread {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path: string;
  line: number | null;
  comments: { nodes: DiffComment[] };
}
export type Line = {
  kind: "hunk" | "add" | "del" | "ctx";
  old?: number;
  new?: number;
  text: string;
};
export function parsePatch(patch: string): Line[] {
  const out: Line[] = [];
  let count = 0,
    countItem = 0;
  for (const raw of patch.split("\n")) {
    const matchItem = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (matchItem) {
      count = Number(matchItem[1]);
      countItem = Number(matchItem[2]);
      out.push({ kind: "hunk", text: raw });
      continue;
    }
    if (raw.startsWith("\\")) continue;
    const sign = raw[0],
      text = raw.slice(1);
    if (sign === "+") out.push({ kind: "add", new: countItem++, text });
    else if (sign === "-") out.push({ kind: "del", old: count++, text });
    else out.push({ kind: "ctx", old: count++, new: countItem++, text });
  }
  return out;
}
const LANGS: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  go: "go",
  py: "python",
  rb: "ruby",
  java: "java",
  kt: "kotlin",
  cs: "csharp",
  css: "css",
  scss: "scss",
  less: "less",
  html: "xml",
  xml: "xml",
  vue: "xml",
  svg: "xml",
  json: "json",
  yml: "yaml",
  yaml: "yaml",
  md: "markdown",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  sql: "sql",
  rs: "rust",
  php: "php",
  swift: "swift",
  cpp: "cpp",
  cc: "cpp",
  h: "cpp",
  c: "c",
  toml: "ini",
  ini: "ini",
};
export const langOf = (path: string) => {
  const text = LANGS[path.split(".").pop()?.toLowerCase() ?? ""];
  return text && hljs.getLanguage(text) ? text : undefined;
};
export const paint = (text: string, lang?: string) => {
  try {
    return lang
      ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
      : escapeHtml(text);
  } catch {
    return escapeHtml(text);
  }
};
