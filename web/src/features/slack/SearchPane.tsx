import { X, Hash } from "lucide-react";
import { cn } from "@/lib/util";
import { fmtWhen } from "./slackFormat";
import { type SlackSearchHit } from "@/types/slackConversation";
import { MessageRow } from "./MessageRow";
import { Skeleton } from "./PaneParts";
import { ReactCtx } from "./slackContext";
import { ChannelIcon } from "./Avatars";

interface SearchPaneProps {
  view: { kind: "search"; q: string } | null;
  hits: SlackSearchHit[] | null;
  nodeId: string;
  chanById: (id: string) => import("@/types/slackConversation").SlackChannel | undefined;
  openChannel: (channel: import("@/types/slackConversation").SlackChannel) => void;
  openThread: (channel: string, ts: string) => void;
  onClose: () => void;
  chatAbout: (
    label: string,
    channel: string,
    ms: { ts: string; user_name?: string; user?: string; text: string }[],
    permalink?: string,
  ) => void;
}

export function SearchPane({
  view,
  hits,
  nodeId,
  chanById,
  openChannel,
  openThread,
  onClose,
  chatAbout,
}: SearchPaneProps) {
  if (!view || view.kind !== "search") return null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="sk-header flex shrink-0 items-center gap-2 px-3 py-2 border-b border-[var(--sk-line)]">
        <button className="sk-icon-btn" aria-label="Close search" onClick={onClose}>
          <X size={15} />
        </button>
        <h1 className="truncate text-sm text-[var(--sk-text)]">
          {hits ? `${hits.length} results for "{view.q}"` : `Searching "{view.q}"…`}
        </h1>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!hits ? (
          <Skeleton />
        ) : (
          <ul className="divide-y divide-[var(--sk-line)]">
            {hits.map((hit) => (
              <li key={hit.permalink || hit.message.ts} className="py-2">
                <button
                  className={
                    "flex items-center gap-1 px-5 pb-0.5 text-left text-3xs font-bold " +
                    "text-[var(--sk-muted)] hover:text-[var(--sk-strong)]"
                  }
                  onClick={() => {
                    const chanByIdItem = chanById(hit.channel);
                    if (chanByIdItem) openChannel(chanByIdItem);
                    openThread(hit.channel, hit.message.thread_ts ?? hit.message.ts);
                  }}
                >
                  <Hash size={11} />
                  {hit.channel_name || hit.channel} · {fmtWhen(hit.message.ts)}
                </button>
                <ReactCtx.Provider value={{ nodeId, channel: hit.channel }}>
                  <MessageRow
                    slackMessage={hit.message}
                    compact={false}
                    onChat={() =>
                      chatAbout(
                        `#${hit.channel_name || hit.channel}`,
                        hit.channel,
                        [hit.message],
                        hit.permalink,
                      )
                    }
                  />
                </ReactCtx.Provider>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
