const HEADING = /^\s{0,3}#{1,6}\s/;
const LIST = /^\s*(?:[-*+]|\d+[.)])\s+/;
const FENCE = /^\s{0,3}(```|~~~)/;
const MAX_CHARS = 420;

export interface DigestSummary {
  summary: string;
  truncated: boolean;
}

const clip = (text: string, count: number) => {
  if (text.length <= count) return text;
  const cut = text.slice(0, count);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > count * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.–—-]+$/, "")}…`;
};

export function summarizeDigest(md: string | undefined | null, maxLines = 4): DigestSummary {
  const full = (md ?? "").replace(/\r\n?/g, "\n").trim();
  if (!full) return { summary: "", truncated: false };
  const lines = full.split("\n");
  let i = 0;
  while (i < lines.length && (HEADING.test(lines[i]) || !lines[i].trim())) i++;
  if (i >= lines.length) {
    const first = lines.find((line) => line.trim())!.replace(/^\s*#+\s*/, "");
    return { summary: first, truncated: lines.filter((line) => line.trim()).length > 1 };
  }
  const block: string[] = [];
  const isList = LIST.test(lines[i]);
  for (let inFence = false; i < lines.length; i++) {
    const linesItem = lines[i];
    if (FENCE.test(linesItem)) inFence = !inFence;
    if (!inFence && (HEADING.test(linesItem) || !linesItem.trim())) break;
    if (!inFence && !isList && LIST.test(linesItem) && block.length) break;
    block.push(linesItem);
  }
  let out = block.slice(0, maxLines);
  if (out.filter((text) => FENCE.test(text)).length % 2)
    out = out.filter((text) => !FENCE.test(text));
  let summary = out.join("\n");
  if (summary.length > MAX_CHARS) summary = clip(summary, MAX_CHARS);
  const norm = (text: string) => text.replace(/\s+/g, " ").trim();
  return { summary, truncated: norm(summary) !== norm(full) };
}
