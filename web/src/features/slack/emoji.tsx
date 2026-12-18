import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import iamcal from "emojibase-data/en/shortcodes/iamcal.json";

// Everything Slack messages can carry beyond plain mrkdwn: emoji (standard and
// the workspace's custom ones), app/list attachment cards, and Block Kit.

// Slack's own emoji names (iamcal's set): shortcode -> character, and character -> Slack's
// image file.
const STANDARD = new Map<string, string>();
const FILE = new Map<string, string>();
// character without FE0F -> file name on Slack's CDN
const NAME = new Map<string, string>();
// character without FE0F -> first shortcode
// Single symbols that are text by default (no Emoji_Presentation: ❤ ☺ 🎞) are spelled with -fe0f in
// Slack's files (iamcal's "unified" names: 2764-fe0f, 1f39e-fe0f). Checked against Slack's CDN.
const bare = (char: string) => char.replace(/\uFE0F/g, "");
for (const [hex, names] of Object.entries(iamcal as Record<string, string | string[]>)) {
  const toLowerCaseItem = hex.toLowerCase();
  const char = String.fromCodePoint(
    ...toLowerCaseItem.split("-").map((text) => parseInt(text, 16)),
  );
  const file =
    !toLowerCaseItem.includes("-") && !/\p{Emoji_Presentation}/u.test(char)
      ? `${toLowerCaseItem}-fe0f`
      : toLowerCaseItem;
  FILE.set(bare(char), file);
  const list = ([] as string[]).concat(names);
  if (!NAME.has(bare(char))) NAME.set(bare(char), list[0]);
  for (const text of list) STANDARD.set(text, char);
}
// Skin tones: Slack's names (:+1::skin-tone-3:) and files (1f44d-1f3fc) add the modifier to the
// base.
const TONES: Record<string, string> = {
  "skin-tone-2": "1f3fb",
  "skin-tone-3": "1f3fc",
  "skin-tone-4": "1f3fd",
  "skin-tone-5": "1f3fe",
  "skin-tone-6": "1f3ff",
};
function fileFor(char: string): string | undefined {
  const known = FILE.get(bare(char));
  if (known) return known;
  const cps = [...bare(char)].map((text) => text.codePointAt(0)!.toString(16));
  const tone = cps.findIndex((text) => Object.values(TONES).includes(text));
  if (tone < 0) return undefined;
  const base = FILE.get(
    String.fromCodePoint(...cps.filter((_, i) => i !== tone).map((text) => parseInt(text, 16))),
  );
  return base
    ? [
        ...base
          .replace(/-fe0f$/, "")
          .split("-")
          .slice(0, 1),
        cps[tone],
        ...cps.slice(1).filter((_, i) => i + 1 !== tone),
      ].join("-")
    : undefined;
}
/**
 * Apps sometimes send http:// image URLs, which the page may not load; their hosts serve https too.
 */
const secureImage = (url?: string) => url?.replace(/^http:\/\//i, "https://");
/**
 * Where a message image loads from. Images on Slack's own file hosts need the Slack session,
 * which only the node has; the Slack page provides a resolver that sends them through the hub's
 * image cache.
 */
/**
 * An image Slack won't serve (deleted, or from another org) disappears instead of showing as
 * broken.
 */
export const hideImage = (event: React.SyntheticEvent<HTMLImageElement>) => {
  event.currentTarget.style.display = "none";
};
export const ImageCtx = createContext<(url?: string) => string | undefined>(secureImage);
// Slack's Apple emoji set, the same images Slack's own clients show.
const APPLE = "https://a.slack-edge.com/production-standard-emoji-assets/16.0/apple-large/";
/**
 * One standard emoji as Slack's Apple image; falls back to the other spelling, then the character.
 */
function AppleEmoji({
  char,
  name,
  className,
}: {
  char: string;
  name?: string;
  className?: string;
}) {
  const file = fileFor(char);
  const [tries, setTries] = useState(0);
  if (!file || tries > 1) return <span title={name ? `:${name}:` : undefined}>{char}</span>;
  const src =
    APPLE +
    (tries === 0 ? file : file.endsWith("-fe0f") ? file.slice(0, -5) : `${file}-fe0f`) +
    ".png";
  return (
    <img
      src={src}
      alt={char}
      title={`:${name ?? NAME.get(bare(char)) ?? ""}:`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setTries((count) => count + 1)}
      className={className ?? EMOJI_INLINE}
    />
  );
}
// Inline emoji: a square a little taller than the text (18px in 15px messages, smaller in smaller
// text) that doesn't make the line taller.
const EMOJI_INLINE = "inline-block h-[1.2em] w-[1.2em] -my-1 align-[-0.25em] object-contain";
// Emoji typed straight into text (pictographs with skin tones, ZWJ sequences, flags, keycaps).
const EMOJI_RE =
  /(\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3)/u;
/** Plain text with its emoji drawn as Slack's Apple images. */
export function withEmoji(text: string, key = 0): ReactNode[] {
  if (!/[\u00a9\u00ae\u203c-\u3299\uD83C-\uDBFF#*0-9]/.test(text)) return [text];
  return text
    .split(new RegExp(EMOJI_RE.source, "gu"))
    .map((part, i) =>
      i % 2 && fileFor(part) ? <AppleEmoji key={`${key}-${i}`} char={part} /> : part,
    )
    .filter((value) => value !== "");
}
export const EMOJI_MISS = "sw:emoji-miss";
/** Workspace custom emoji (name -> image URL or "alias:name"), shared with every Emoji below. */
export const EmojiCtx = createContext<Record<string, string>>({});
function resolve(name: string, custom: Record<string, string>): { url?: string; char?: string } {
  let splitItem = name.split("::")[0];
  for (let i = 0; i < 4; i++) {
    const customItem = custom[splitItem];
    if (customItem?.startsWith("alias:")) {
      splitItem = customItem.slice(6);
      continue;
    }
    if (customItem) return { url: customItem };
    break;
  }
  return { char: STANDARD.get(splitItem) };
}
/** Emoji names matching a search, standard first then the workspace's own. */
export function findEmoji(text: string, custom: Record<string, string>, max = 48): string[] {
  const replaceItem = text.trim().toLowerCase().replace(/:/g, "");
  if (!replaceItem) return [];
  const out: string[] = [];
  for (const text of [...STANDARD.keys(), ...Object.keys(custom)]) {
    if (text.includes(replaceItem) && !out.includes(text)) out.push(text);
    if (out.length >= max) break;
  }
  return out.sort(
    (first, second) =>
      Number(!second.startsWith(replaceItem)) - Number(!first.startsWith(replaceItem)) ||
      first.length - second.length,
  );
}
/** Plain-text emoji for places that can't hold an image (notifications, titles). */
export const emojiChar = (name: string) => STANDARD.get(name.split("::")[0]) ?? `:${name}:`;
export function Emoji({ name, className }: { name: string; className?: string }) {
  const custom = useContext(EmojiCtx);
  const resolveItem = resolve(name, custom);
  const missing = !resolveItem.url && !resolveItem.char;
  // Tell the Slack page about a :name: nobody knows; it may be a custom emoji added since the list
  // was cached.
  useEffect(() => {
    if (missing) window.dispatchEvent(new CustomEvent(EMOJI_MISS));
  }, [missing]);
  if (resolveItem.url)
    return (
      <img
        src={resolveItem.url}
        alt={`:${name}:`}
        title={`:${name}:`}
        loading="lazy"
        className={className ?? EMOJI_INLINE}
      />
    );
  const tone = TONES[name.split("::")[1] ?? ""];
  if (resolveItem.char)
    return (
      <AppleEmoji
        char={
          tone
            ? bare(resolveItem.char) + String.fromCodePoint(parseInt(tone, 16))
            : resolveItem.char
        }
        name={name.split("::")[0]}
        className={className}
      />
    );
  return <span title={`:${name}:`}>{`:${name}:`}</span>;
}
