import { useEffect, useState } from "react";
import { MessageSquare } from "lucide-react";
import { api } from "@/api/client";
import { type SlackChannel, type SlackMessage, type HistoryPage } from "@/types/slackConversation";
import { PaneHeader, paneTitle, Skeleton, onEntry } from "@/features/slack/PaneParts";
import { ChannelIcon } from "@/features/slack/Avatars";
import { mpimName } from "@/features/slack/conversationNames";
import { MessageRow } from "@/features/slack/MessageRow";
import { Empty } from "@/components/ui/layout";

export function ThreadsFeed({
  nodeId,
  channels,
  onOpen,
  onBack,
}: {
  nodeId: string;
  channels: SlackChannel[];
  onOpen: (slackChannel: SlackChannel, slackMessage: SlackMessage) => void;
  onBack?: () => void;
}) {
  const [entries, setEntries] = useState<{ channel: SlackChannel; message: SlackMessage }[] | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const ids = channels.map((channel) => channel.id).join(",");
  useEffect(() => {
    let live = true;
    setEntries(null);
    setFailed(false);
    Promise.all(
      channels.map(async (channel) => {
        const rpcItem = await api.rpc<HistoryPage>(nodeId, "slack.history", {
          channel: channel.id,
          limit: 80,
        });
        return rpcItem.messages
          .filter((message) => message.reply_count)
          .map((message) => ({ channel, message }));
      }),
    )
      .then((pages) => {
        if (live)
          setEntries(
            pages
              .flat()
              .sort(
                (first, second) =>
                  Number(second.message.latest_reply ?? second.message.ts) -
                  Number(first.message.latest_reply ?? first.message.ts),
              ),
          );
      })
      .catch(() => {
        if (live) {
          setFailed(true);
          setEntries([]);
        }
      });
    return () => {
      live = false;
    };
  }, [nodeId, ids]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader onBack={onBack}>
        <h1 className={paneTitle}>Threads</h1>
        <p className="text-3xs text-[var(--sk-muted)]">
          Recent threads in your most active conversations
        </p>
      </PaneHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!entries ? (
          <Skeleton />
        ) : !entries.length ? (
          <Empty
            icon={MessageSquare}
            title={failed ? "Couldn't load threads" : "No recent threads"}
          >
            Open a conversation to start a thread.
          </Empty>
        ) : (
          entries.map(({ channel, message }) => (
            <div
              key={`${channel.id}:${message.ts}`}
              className={
                "cursor-pointer border-b border-[var(--sk-line)] py-2 " +
                "hover:bg-[var(--sk-hover)]"
              }
              onClick={onEntry(() => onOpen(channel, message))}
            >
              <button
                className={
                  "flex items-center gap-1 px-5 text-xs font-bold text-[var(--sk-strong)] " +
                  "hover:underline max-md:min-h-11 max-md:px-3"
                }
                onClick={() => onOpen(channel, message)}
              >
                <ChannelIcon slackChannel={channel} className="h-3.5 w-3.5" />
                {channel.kind === "im" ? channel.name : mpimName(channel)}
              </button>
              <MessageRow
                slackMessage={message}
                compact={false}
                onThread={() => onOpen(channel, message)}
              />
            </div>
          ))
        )}
      </div>
    </div>
  );
}
