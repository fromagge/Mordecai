import { type ReactNode } from "react";
import { emojiChar, withEmoji, Emoji } from "./emoji";

export type El = Record<string, any>;
export const isElementNode = (data: unknown): data is El =>
  typeof data === "object" && data !== null && !Array.isArray(data);
/** Slack sometimes sends an item's title as rich-text JSON (Slack Lists); show its words. */
export function richPlain(value?: string): string {
  const trimItem = (value ?? "").trim();
  if (!trimItem.startsWith("[{") && !trimItem.startsWith('{"type"')) return value ?? "";
  try {
    const out: string[] = [];
    const walk = (data: unknown) => {
      if (Array.isArray(data)) return data.forEach(walk);
      if (!isElementNode(data)) return;
      if (data.type === "text" && typeof data.text === "string") out.push(data.text);
      else if (data.type === "link") out.push(data.text || data.url);
      else if (data.type === "user") out.push(`@${data.user_name ?? data.user_id}`);
      else if (data.type === "emoji") out.push(emojiChar(data.name));
      walk(data.elements);
    };
    walk(JSON.parse(trimItem));
    return out.join("") || trimItem;
  } catch {
    return trimItem;
  }
}
function Inline({ el, link }: { el: El; link: (href: string, label: ReactNode) => ReactNode }) {
  const st = isElementNode(el.style) ? el.style : {};
  const wrap = (value: ReactNode) => {
    if (st.code)
      value = (
        <code
          className={
            "rounded border border-white/10 bg-[var(--sk-tint)] " +
            "px-1 font-mono text-[0.85em] text-[#e8912d]"
          }
        >
          {value}
        </code>
      );
    if (st.bold) value = <strong className="font-bold text-[var(--sk-strong)]">{value}</strong>;
    if (st.italic) value = <em>{value}</em>;
    if (st.strike) value = <s>{value}</s>;
    return value;
  };
  switch (el.type) {
    case "text":
      return wrap(
        <span className="whitespace-pre-wrap break-words">{withEmoji(String(el.text ?? ""))}</span>,
      );
    case "link":
      return wrap(link(el.url, el.text || el.url));
    case "user":
      return <span className="sk-mention">@{el.user_name ?? el.user_id}</span>;
    case "usergroup":
      return <span className="sk-mention">@{el.usergroup_id}</span>;
    case "channel":
      return <span className="sk-mention">#{el.channel_name ?? el.channel_id}</span>;
    case "broadcast":
      return <span className="sk-mention-me">@{el.range}</span>;
    case "emoji":
      return <Emoji name={el.skin_tone ? `${el.name}::skin-tone-${el.skin_tone}` : el.name} />;
    case "date":
      return <span>{el.fallback ?? new Date(el.timestamp * 1000).toLocaleString()}</span>;
    default:
      return typeof el.text === "string" ? <span>{el.text}</span> : null;
  }
}
export function RichText({
  el,
  link,
}: {
  el: El;
  link: (href: string, label: ReactNode) => ReactNode;
}) {
  const items = (Array.isArray(el.elements) ? el.elements : []).filter(isElementNode);
  const inline = (els: El[]) => els.map((elItem, i) => <Inline key={i} el={elItem} link={link} />);
  switch (el.type) {
    case "rich_text":
      return (
        <div className="space-y-1">
          {items.map((item, i) => (
            <RichText key={i} el={item} link={link} />
          ))}
        </div>
      );
    case "rich_text_section":
      return <div>{inline(items)}</div>;
    case "rich_text_preformatted":
      return (
        <pre
          className={
            "my-1 overflow-x-auto whitespace-pre-wrap rounded " +
            "border border-white/10 bg-black/25 p-2 font-mono " +
            "text-xs"
          }
        >
          {inline(items)}
        </pre>
      );
    case "rich_text_quote":
      return (
        <blockquote className="border-l-4 border-[var(--sk-outline)] pl-3">
          {inline(items)}
        </blockquote>
      );
    case "rich_text_list": {
      const List = el.style === "ordered" ? "ol" : "ul";
      return (
        <List className={el.style === "ordered" ? "list-decimal pl-6" : "list-disc pl-6"}>
          {items.map((item, i) => (
            <li key={i}>
              <RichText el={item} link={link} />
            </li>
          ))}
        </List>
      );
    }
    default:
      return null;
  }
}
/** Plain text with :emoji: shortcodes drawn (button labels and other plain_text). */
export function EmojiText({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/(:[a-z0-9_+'-]+:)/)
        .map((part, i) =>
          /^:[a-z0-9_+'-]+:$/.test(part) ? <Emoji key={i} name={part.slice(1, -1)} /> : part,
        )}
    </>
  );
}
