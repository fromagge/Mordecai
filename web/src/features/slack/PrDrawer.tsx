import { useEffect } from "react";
import { MessageSquarePlus, X } from "lucide-react";
import { prLabel, type ListColumn, type PrItem } from "@/features/slack/slackList";
import { GitHubIcon, JiraIcon, SlackIcon } from "@/components/ui/BrandIcons";
import { agoFromEpochSeconds } from "@/lib/format/time";
import { StatusPill, Cell } from "@/features/slack/prCells";

export function PrDrawer({
  it,
  columns,
  nameKey,
  mobile,
  slackUrl,
  onClose,
  onChat,
  onTicket,
}: {
  it: PrItem;
  columns: ListColumn[];
  nameKey?: string;
  mobile: boolean;
  slackUrl?: string;
  onClose: () => void;
  onChat: () => void;
  onTicket: (text: string) => void;
}) {
  useEffect(() => {
    const callback = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", callback);
    return () => window.removeEventListener("keydown", callback);
  }, [onClose]);
  const body = (
    <>
      {mobile && <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-white/15" />}
      <header className="flex items-start gap-2 px-4 pb-3 pt-3">
        <div className="min-w-0 flex-1 space-y-2">
          <h2 className="text-base font-medium leading-snug text-zinc-100">{it.name}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill selectOpt={it.status} />
            {it.ticketKey && (
              <button
                className={
                  "inline-flex items-center gap-1 font-mono " +
                  "text-xs text-sky-300 hover:underline"
                }
                onClick={() => onTicket(it.ticketKey!)}
              >
                <JiraIcon size={12} />
                {it.ticketKey}
              </button>
            )}
          </div>
        </div>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <X size={15} />
        </button>
      </header>
      <div className="flex flex-wrap gap-2 border-b border-line px-4 pb-3">
        <button className="btn btn-accent max-md:flex-1" onClick={onChat}>
          <MessageSquarePlus size={14} />
          Start chat for this PR
        </button>
        {slackUrl && (
          <a className="btn max-md:flex-1" href={slackUrl} target="_blank" rel="noreferrer">
            <SlackIcon size={13} />
            Open in Slack
          </a>
        )}
        {it.pr && (
          <a className="btn btn-ghost" href={it.pr.url} target="_blank" rel="noreferrer">
            <GitHubIcon size={13} />
            {prLabel(it.pr)}
          </a>
        )}
      </div>
      <dl className="min-h-0 flex-1 space-y-0 overflow-y-auto px-4 py-2 text-sm">
        {columns
          .filter((column) => column.key !== nameKey)
          .map((column) => (
            <div
              key={column.key}
              className={
                "grid grid-cols-[8.5rem_minmax(0,1fr)] items-start gap-3 border-b " +
                "border-white/[0.04] py-2 last:border-0"
              }
            >
              <dt className="truncate pt-px text-xs text-ink-3">{column.name}</dt>
              <dd className="min-w-0 text-ink-2">
                <Cell col={column} data={it.row.values?.[column.name]} />
              </dd>
            </div>
          ))}
        {(it.created || it.updated) && (
          <div className="flex gap-4 py-3 text-2xs text-ink-3">
            {it.created && <span>Created {agoFromEpochSeconds(it.created)}</span>}
            {it.updated && <span>Updated {agoFromEpochSeconds(it.updated)}</span>}
          </div>
        )}
      </dl>
    </>
  );
  if (mobile)
    return (
      <div className="fixed inset-0 z-50 flex flex-col justify-end">
        <div className="absolute inset-0 animate-fade-in bg-black/60" onClick={onClose} />
        <section
          role="dialog"
          aria-label={`PR ${it.name}`}
          className={
            "relative flex max-h-[88dvh] animate-sheet-up flex-col rounded-t-2xl border-t " +
            "border-line-strong bg-overlay pb-safe shadow-sheet"
          }
        >
          {body}
        </section>
      </div>
    );
  return (
    <section
      role="dialog"
      aria-label={`PR ${it.name}`}
      className={
        "absolute inset-y-0 right-0 z-20 flex w-[28rem] max-w-full animate-fade-in flex-col " +
        "border-l border-line-strong bg-panel shadow-pop"
      }
    >
      {body}
    </section>
  );
}
