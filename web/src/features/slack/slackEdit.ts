// Editing a Slack message without losing anything: Slack stores mentions, channels and links as
// <@U123|Name>, <#C123|name> and <https://x|label>, and escapes & < >. The editor shows what a
// person reads (@Name, #name, [label](url), plain & < >) and saving turns it back into Slack's
// form, so formatting markers, emoji codes and mentions all survive the round trip.

import { escapeHtml } from "@/lib/format/html";

export interface Editable {
  text: string;
  tokens: [shown: string, raw: string][];
}

const unescape = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Slack's stored text -> what the edit box shows. `names` resolves bare <@U123> mentions. */
export function toEditable(text: string, names: Record<string, string> = {}): Editable {
  const tokens: Editable["tokens"] = [];
  const keep = (shown: string, raw: string) => {
    if (!tokens.some(([text]) => text === shown)) tokens.push([shown, raw]);
    return shown;
  };
  const out = text.split(/(<[^<>\n]+>)/).map((part, i) => {
    if (i % 2 === 0) return unescape(part);
    const body = part.slice(1, -1);
    const [target, label] = [
      body.split("|")[0],
      body.includes("|") ? unescape(body.slice(body.indexOf("|") + 1)) : "",
    ];
    if (target.startsWith("@"))
      // saved as <@U123>, Slack's canonical form
      return keep(`@${label || names[target.slice(1)] || target.slice(1)}`, `<${target}>`);
    if (target.startsWith("#")) return keep(`#${label || target.slice(1)}`, part);
    // @here, @channel, user groups
    if (target.startsWith("!")) return keep(label || `@${target.slice(1).split("^")[0]}`, part);
    const url = unescape(target);
    return label && label !== url ? `[${label}](${url})` : url;
  });
  return { text: out.join(""), tokens };
}

/** What the edit box holds -> Slack's text, restoring the mentions and links it started with. */
export function fromEditable(edited: string, tokens: Editable["tokens"]): string {
  // Links the editor shows as [label](url) go back to <url|label>; everything else is escaped.
  const parts = edited.split(/(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/);
  let out = parts
    .map((part, i) => {
      if (i % 2 === 0) return escapeHtml(part);
      const matchItem = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/)!;
      return `<${escapeHtml(matchItem[2])}|${escapeHtml(matchItem[1])}>`;
    })
    .join("");
  // Mentions and channels: longest first so "@Ana Maria" wins over "@Ana".
  for (const [shown, raw] of [...tokens].sort(
    (first, second) => second[0].length - first[0].length,
  )) {
    const safe = escapeHtml(shown).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(^|[^\\w@#])${safe}(?![\\w])`, "g"), (_, pre) => pre + raw);
  }
  return out;
}
