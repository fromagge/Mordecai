const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Swaps each picked "@Name" for Slack's <@UID> (or <!here>); other @text stays as typed. */
export function resolveMentions(text: string, picked: Map<string, string>) {
  let out = text;
  for (const [label, token] of [...picked].sort((a, b) => b[0].length - a[0].length))
    out = out.replace(
      new RegExp(`(^|\\s)@${escapeRe(label)}(?![\\p{L}\\p{N}_])`, "gu"),
      (_, lead: string) => lead + token,
    );
  return out;
}

/** A name is up to this many words / characters, like Slack's own @ search. */
const MENTION_WORDS = 3;
const MENTION_CHARS = 40;
const MENTION_RE = new RegExp(`(^|\\s)@((?:[^\\s@]+(?: [^\\s@]+){0,${MENTION_WORDS - 1}} ?)?)$`);

/** The "@query" being typed at the end of the text before the caret, or null. The query may hold
 * spaces ("@Sebastian Mon"), but not a newline, a second @ or more than 3 words; a name already
 * picked (followed by a space or the end) is done, not a query. */
export function activeMention(
  textBeforeCaret: string,
  pickedLabels: Iterable<string> = [],
): { start: number; query: string } | null {
  const match = MENTION_RE.exec(textBeforeCaret);
  if (!match) return null;
  const query = match[2];
  if (query.length > MENTION_CHARS) return null;
  for (const label of pickedLabels)
    if (query === label || query.startsWith(`${label} `)) return null;
  return { start: textBeforeCaret.length - query.length - 1, query };
}
