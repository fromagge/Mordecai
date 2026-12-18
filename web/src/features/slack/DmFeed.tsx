import { useState } from "react";
import { MessageSquare, Search } from "lucide-react";
import { cn } from "@/lib/util";
import { type SlackChannel } from "@/types/slackConversation";
import { recentFirst, mpimName } from "@/features/slack/conversationNames";
import { PaneHeader, paneTitle } from "@/features/slack/PaneParts";
import { DmRow } from "@/features/slack/DmRow";
import { usePresence } from "@/features/slack/slackCaches";
import { Empty } from "@/components/ui/layout";

/** Slack's Direct messages view: every DM and group DM, newest first, with the last message. */
export function DmFeed({
  nodeId,
  channels,
  me,
  selected,
  onOpen,
  onBack,
}: {
  nodeId: string;
  channels: SlackChannel[];
  me?: string;
  selected?: string;
  onOpen: (slackChannel: SlackChannel) => void;
  onBack?: () => void;
}) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [find, setFind] = useState("");
  const toLowerCaseItem = find.trim().toLowerCase();
  const dms = recentFirst(
    channels.filter((channel) => channel.kind === "im" || channel.kind === "mpim"),
  ).filter(
    (slackChannel) =>
      (!unreadOnly || slackChannel.unread || slackChannel.mentions) &&
      (!toLowerCaseItem || mpimName(slackChannel).toLowerCase().includes(toLowerCaseItem)),
  );
  const presence = usePresence(
    nodeId,
    dms.flatMap((slackChannel) =>
      slackChannel.kind === "im" && slackChannel.user ? [slackChannel.user] : [],
    ),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="slack-dms">
      <PaneHeader
        onBack={onBack}
        actions={
          <label
            className={
              "flex cursor-pointer items-center gap-2 text-[0.8125rem] " + "text-[var(--sk-text)]"
            }
          >
            Unreads
            <button
              type="button"
              role="switch"
              aria-checked={unreadOnly}
              aria-label="Show only unread DMs"
              onClick={() => setUnreadOnly(!unreadOnly)}
              className={cn(
                "relative h-[18px] w-[30px] rounded-full transition-colors",
                unreadOnly ? "bg-[#1d9bd1]" : "bg-white/25",
              )}
            >
              <span
                className={cn(
                  "absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white transition-all",
                  unreadOnly ? "left-[14px]" : "left-[2px]",
                )}
              />
            </button>
          </label>
        }
      >
        <h1 className={paneTitle}>Direct messages</h1>
      </PaneHeader>
      <div className="border-b border-[var(--sk-line)] px-4 py-2 max-md:px-3">
        <label
          className={
            "flex h-8 items-center gap-2 rounded-md border border-[var(--sk-line)] bg-black/20 " +
            "px-2 focus-within:border-white/40"
          }
        >
          <Search size={14} className="shrink-0 text-[var(--sk-muted)]" />
          <input
            value={find}
            onChange={(event) => setFind(event.target.value)}
            placeholder="Find a DM…"
            aria-label="Find a DM"
            className={
              "sk-msg min-w-0 flex-1 bg-transparent text-[var(--sk-strong)] outline-none " +
              "placeholder:text-[var(--sk-muted)]"
            }
          />
        </label>
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-[var(--sk-line)] overflow-y-auto">
        {!dms.length && (
          <li>
            <Empty
              icon={MessageSquare}
              title={unreadOnly ? "You're all caught up" : "No direct messages"}
            >
              {unreadOnly
                ? "No unread DMs."
                : toLowerCaseItem
                  ? `Nothing matches “${find}”.`
                  : "Start one with the pencil above."}
            </Empty>
          </li>
        )}
        {dms.map((slackChannelItem) => (
          <DmRow
            key={slackChannelItem.id}
            nodeId={nodeId}
            slackChannel={slackChannelItem}
            me={me}
            active={slackChannelItem.id === selected}
            presence={slackChannelItem.user ? presence[slackChannelItem.user] : undefined}
            onOpen={onOpen}
          />
        ))}
      </ul>
    </div>
  );
}
