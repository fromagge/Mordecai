import { type ReactNode } from "react";
import { Check, ExternalLink, Minus } from "lucide-react";
import { api } from "@/api/client";
import { cn } from "@/lib/util";
import {
  cellText,
  checkboxValue,
  linkValue,
  optionColor,
  prLabel,
  selectValue,
  userValue,
  type ListColumn,
  type PrItem,
  type SelectOpt,
} from "@/features/slack/slackList";
import { GitHubIcon, JiraIcon } from "@/components/ui/BrandIcons";
import { initials } from "@/components/ui/avatars";

const meCache = new Map<string, Promise<string[]>>();
export function slackMe(nodeId: string): Promise<string[]> {
  let promise = meCache.get(nodeId);
  if (!promise) {
    promise = api
      .rpc<{ user_id?: string }>(nodeId, "slack.mentions", { count: 1 })
      .then(async (data) => {
        if (!data.user_id) return [];
        const rpcItem = await api.rpc<{ id: string; name?: string; real_name?: string }>(
          nodeId,
          "slack.user",
          { id_or_name: data.user_id },
        );
        return [rpcItem.real_name ?? "", rpcItem.name ?? ""].filter(Boolean);
      });
    promise.catch(() => meCache.delete(nodeId));
    meCache.set(nodeId, promise);
  }
  return promise;
}
const hue = (text = "") =>
  [...text].reduce((total, text) => (total * 31 + text.charCodeAt(0)) % 360, 7);
export function Initials({ name, className }: { name: string; className?: string }) {
  return (
    <span
      title={name}
      className={cn(
        "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-3xs " +
          "font-semibold text-zinc-100 ring-2 ring-canvas",
        className,
      )}
      style={{ backgroundColor: `oklch(42% 0.06 ${hue(name)})` }}
    >
      {initials(name)}
    </span>
  );
}
export function StatusPill({
  selectOpt: selectOpt,
  className,
}: {
  selectOpt?: SelectOpt;
  className?: string;
}) {
  if (!selectOpt) return <span className="text-ink-4">—</span>;
  const optionColorItem = optionColor(selectOpt.color);
  return (
    <span
      className={cn("pill max-w-full text-zinc-200", className)}
      style={{ backgroundColor: `${optionColorItem}1f`, borderColor: `${optionColorItem}55` }}
    >
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: optionColorItem }}
      />
      <span className="truncate">{selectOpt.label}</span>
    </span>
  );
}
export function CheckMark({ flag: flag, label }: { flag?: boolean; label: string }) {
  if (flag === undefined)
    return (
      <span aria-label={`${label}: not set`} className="inline-block w-4 text-center text-ink-4">
        ·
      </span>
    );
  return flag ? (
    <span
      aria-label={`${label}: yes`}
      title={`${label}: yes`}
      className={
        "inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/15 " +
        "text-emerald-400"
      }
    >
      <Check size={11} strokeWidth={3} />
    </span>
  ) : (
    <span
      aria-label={`${label}: no`}
      title={`${label}: no`}
      className={
        "inline-flex h-4 w-4 items-center justify-center rounded-full border border-line-strong " +
        "text-ink-4"
      }
    >
      <Minus size={9} />
    </span>
  );
}
export function PrName({
  it,
  onTicket,
  clamp,
}: {
  it: PrItem;
  onTicket: (key: string) => void;
  clamp?: boolean;
}) {
  const rest = it.ticketKey ? it.name.replace(it.ticketKey, "").replace(/^[\s:·—-]+/, "") : it.name;
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      {it.ticketKey && (
        <button
          type="button"
          title={`Open ${it.ticketKey}`}
          onClick={(event) => {
            event.stopPropagation();
            onTicket(it.ticketKey!);
          }}
          className={
            "inline-flex shrink-0 items-center gap-1 self-center rounded px-1 font-mono " +
            "text-2xs text-sky-300 hover:bg-sky-500/10 hover:underline"
          }
        >
          <JiraIcon size={10} />
          {it.ticketKey}
        </button>
      )}
      <span className={cn("min-w-0 text-zinc-100", clamp ? "line-clamp-2" : "truncate")}>
        {rest || it.name}
      </span>
    </span>
  );
}
function LinkOut({
  href,
  children,
  title,
  className,
}: {
  href: string;
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title ?? href}
      onClick={(event) => event.stopPropagation()}
      className={cn(
        "inline-flex min-w-0 items-center gap-1 text-ink-2 hover:text-zinc-100 hover:underline",
        className,
      )}
    >
      {children}
    </a>
  );
}
export function PrLinks({ it }: { it: PrItem }) {
  return (
    <span className="flex items-center gap-2.5">
      {it.pr && (
        <LinkOut href={it.pr.url} title={`GitHub PR ${it.pr.url}`}>
          <GitHubIcon size={13} className="text-zinc-300" />
          <span className="font-mono text-2xs">{prLabel(it.pr)}</span>
        </LinkOut>
      )}
      {it.env && (
        <LinkOut href={it.env.url} title={`PR environment ${it.env.url}`}>
          <ExternalLink size={12} />
          <span className="text-2xs">Env</span>
        </LinkOut>
      )}
    </span>
  );
}
export function Cell({ col, data: data }: { col: ListColumn; data: unknown }) {
  if (data == null || data === "" || (Array.isArray(data) && !data.length))
    return <span className="text-ink-4">—</span>;
  switch (col.type) {
    case "select":
      return (
        <span className="flex flex-wrap gap-1">
          {selectValue(data).map((selectOptItem) => (
            <StatusPill key={selectOptItem.label} selectOpt={selectOptItem} />
          ))}
        </span>
      );
    case "user":
      return (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {userValue(data).map((text) => (
            <span key={text} className="inline-flex items-center gap-1.5">
              <Initials name={text} className="ring-0" />
              {text}
            </span>
          ))}
        </span>
      );
    case "link": {
      const linkValueItem = linkValue(data)!;
      const gh = /github\.com/.test(linkValueItem.url);
      return (
        <LinkOut href={linkValueItem.url} className="break-all">
          {gh ? (
            <GitHubIcon size={13} className="shrink-0 text-zinc-300" />
          ) : (
            <ExternalLink size={12} className="shrink-0" />
          )}
          <span className="truncate">
            {gh
              ? `${linkValueItem.url.replace(/^https:\/\/github\.com\//, "")}`
              : linkValueItem.label || linkValueItem.url}
          </span>
        </LinkOut>
      );
    }
    case "checkbox":
      return (
        <span className="inline-flex items-center gap-1.5">
          <CheckMark flag={checkboxValue(data)} label={col.name} />
          {checkboxValue(data) ? "Yes" : "No"}
        </span>
      );
    case "date":
      return (
        <span className="tabular-nums">
          {new Date(`${data}T12:00:00`).toLocaleDateString([], {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </span>
      );
    default:
      return <span className="whitespace-pre-wrap break-words">{cellText(col.type, data)}</span>;
  }
}
export interface Saved {
  status: string;
  mine: boolean;
}
