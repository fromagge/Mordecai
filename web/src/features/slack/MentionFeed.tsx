import { RefreshCw, Hash } from "lucide-react";
import { cn } from "@/lib/util";
import { fmtWhen } from "./slackFormat";
import { api } from "@/api/client";
import { type View } from "./PaneParts";
import { onEntry } from "./PaneParts";
import { ChannelIcon } from "./Avatars";
import { type SlackSearchHit } from "@/types/slackConversation";
import { MessageRow } from "./MessageRow";
import { Empty } from "@/components/ui/layout";
import { Skeleton } from "./PaneParts";
import { ReactCtx } from "./slackContext";
import { where } from "./conversationNames";

interface MentionFeedProps {
  nodeId: string;
  mentions: SlackSearchHit[] | null;
  thread: { channel: string; ts: string } | null;
  chanById: (id: string) => import("@/types/slackConversation").SlackChannel | undefined;
  openThread: (channel: string, ts: string) => void;
  loadMentions: (fresh: boolean) => void;
  chatAbout: (
    label: string,
    channel: string,
    ms: { ts: string; user_name?: string; user?: string; text: string }[],
    permalink?: string,
  ) => void;
}

export function MentionFeed({
  nodeId,
  mentions,
  thread,
  chanById,
  openThread,
  loadMentions,
  chatAbout,
}: MentionFeedProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="sk-header flex shrink-0 items-center gap-2 px-3 py-2 border-b border-[var(--sk-line)]">
        <button
          className="sk-icon-btn"
          aria-label="Refresh mentions"
          title="Refresh"
          onClick={() => loadMentions(true)}
        >
          <RefreshCw size={14} />
        </button>
        <h1 className="truncate text-sm text-[var(--sk-text)] flex-1">
          Mentions
          {mentions && (
            <span className="text-xs font-normal text-[var(--sk-muted)]">{mentions.length}</span>
          )}
        </h1>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!mentions ? (
          <Skeleton />
        ) : !mentions.length ? (
          <Empty icon={Hash} title="No mentions">
            Messages that @-mention you show up here.
          </Empty>
        ) : (
          <ul className="divide-y divide-[var(--sk-line)]">
            {mentions.map((mention) => {
              const chanByIdItem = chanById(mention.channel);
              const label = chanByIdItem
                ? where(chanByIdItem)
                : mention.channel_name.startsWith("D") || /\s/.test(mention.channel_name)
                  ? mention.channel_name
                  : `#${mention.channel_name}`;
              const tts = mention.message.thread_ts ?? mention.message.ts;
              const selected = thread?.channel === mention.channel && thread.ts === tts;
              return (
                <li
                  key={mention.permalink || mention.message.ts}
                  data-mention={mention.message.ts}
                  className={cn(
                    "cursor-pointer py-2 transition-colors hover:bg-[var(--sk-hover)]",
                    selected && "bg-[#1d9bd1]/[0.12] hover:bg-[#1d9bd1]/[0.12]",
                  )}
                  onClick={onEntry(() => openThread(mention.channel, tts))}
                >
                  <div
                    className={
                      "flex items-center gap-1.5 px-5 pb-0.5 text-3xs text-[var(--sk-muted)] " +
                      "max-md:px-3"
                    }
                  >
                    {chanByIdItem ? (
                      <ChannelIcon slackChannel={chanByIdItem} className="h-3 w-3" />
                    ) : (
                      <Hash size={11} />
                    )}
                    <span className="truncate font-bold">{label.replace(/^#/, "")}</span>
                    <span>·</span>
                    <span className="shrink-0">{fmtWhen(mention.message.ts)}</span>
                  </div>
                  <ReactCtx.Provider value={{ nodeId, channel: mention.channel }}>
                    <MessageRow
                      slackMessage={mention.message}
                      compact={false}
                      onThread={() => openThread(mention.channel, tts)}
                      onChat={() =>
                        chatAbout(label, mention.channel, [mention.message], mention.permalink)
                      }
                    />
                  </ReactCtx.Provider>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
