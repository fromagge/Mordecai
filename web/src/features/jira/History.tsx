import Markdown from "@/components/ui/Markdown";
import { Avatar, PriorityIcon, StatusLozenge } from "./index";
import { ago } from "@/lib/format/time";
import { capitalize } from "@/lib/format/text";

export interface HistoryItem {
  field: string;
  field_type: string;
  from: string;
  to: string;
  to_md?: string;
  from_category?: string;
  to_category?: string;
}
export interface HistoryEntry {
  id: string;
  author: string;
  created: string;
  items: HistoryItem[];
}
const chip = "rounded bg-blue-400/10 px-1.5 py-0.5 text-blue-200";
export function HistoryChange({ item }: { item: HistoryItem }) {
  const field = item.field.toLowerCase().replace(/\s/g, "");
  const value = (text: string, category?: string) => {
    if (!text) return <span className="text-zinc-500">None</span>;
    if (field === "status") return <StatusLozenge status={text} category={category} />;
    if (field === "assignee")
      return (
        <span className="inline-flex items-center gap-2">
          <Avatar name={text} size={16} />
          {text}
        </span>
      );
    if (field === "priority")
      return (
        <span className="inline-flex items-center gap-1">
          <PriorityIcon priority={text} />
          {text}
        </span>
      );
    if (/sprint|fixversion/.test(field)) return <span className={chip}>{text}</span>;
    return text;
  };
  if (field === "description" || item.to_md != null || item.to === "(text changed)")
    return (
      <details className="rounded border border-zinc-700 p-2">
        <summary className="cursor-pointer">{item.field}: (text changed)</summary>
        {item.to_md ? (
          <Markdown text={item.to_md} />
        ) : (
          <p className="mt-2 text-zinc-500">Text preview unavailable.</p>
        )}
      </details>
    );
  if (field === "labels") {
    const split = (text: string) => text.split(/[,\s]+/).filter(Boolean);
    const old = split(item.from),
      next = split(item.to);
    const removed = old.filter((text) => !next.includes(text)),
      added = next.filter((text) => !old.includes(text));
    return (
      <div className="flex flex-wrap gap-2">
        {removed.map((text) => (
          <span key={`-${text}`} className="rounded bg-red-400/10 px-1.5 text-red-300">
            −{text}
          </span>
        ))}
        {added.map((text) => (
          <span key={`+${text}`} className={chip}>
            +{text}
          </span>
        ))}
        {!removed.length && !added.length && <span>No label changes</span>}
      </div>
    );
  }
  const plain = !/^(status|assignee|priority)$/.test(field) && !/sprint|fixversion/.test(field);
  return (
    <div className="flex flex-wrap items-center gap-2 break-words">
      {plain ? (
        <del className="text-zinc-500">{value(item.from)}</del>
      ) : (
        value(item.from, item.from_category)
      )}
      <span aria-label="Changed to" className="text-zinc-500">
        →
      </span>
      {value(item.to, item.to_category)}
    </div>
  );
}
export function HistoryRow({ entry }: { entry: HistoryEntry }) {
  return (
    <article data-history-id={entry.id} className="flex gap-3 text-xs">
      <Avatar name={entry.author} size={32} />
      <div className="min-w-0 flex-1 space-y-3">
        <header className="flex flex-wrap items-center gap-2">
          <span>
            <strong>{entry.author || "Unknown author"}</strong> changed the{" "}
            {entry.items.map((i) => i.field).join(", ")}
          </span>
          <time title={entry.created} className="text-zinc-500">
            {capitalize(ago(entry.created))}
          </time>
        </header>
        {entry.items.map((item, i) => (
          <div key={i}>
            {entry.items.length > 1 && <p className="mb-1 text-zinc-400">{item.field}</p>}
            <HistoryChange item={item} />
          </div>
        ))}
      </div>
    </article>
  );
}
