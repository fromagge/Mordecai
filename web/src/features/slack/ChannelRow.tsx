import { cn } from "@/lib/util";
import { type SlackChannel } from "@/types/slackConversation";
import { ChannelIcon } from "./Avatars";
import { PresenceDot } from "./Avatars";
import { usePresence } from "./slackCaches";
import { mpimName } from "./conversationNames";

interface ChannelRowProps {
  slackChannel: SlackChannel;
  activeId?: string;
  presence: ReturnType<typeof usePresence>;
  onClick: (slackChannel: SlackChannel) => void;
}

export function ChannelRow({ slackChannel, activeId, presence, onClick }: ChannelRowProps) {
  return (
    <button
      key={slackChannel.id}
      onClick={() => onClick(slackChannel)}
      data-active={activeId === slackChannel.id}
      data-unread={!!slackChannel.unread}
      data-id={slackChannel.id}
      {...(slackChannel.mentions ? { "data-mentions": slackChannel.mentions } : {})}
      className="sk-row w-full !gap-[5px] !pl-6 max-md:min-h-11"
    >
      <span className="flex w-5 shrink-0 justify-center">
        <span className="relative flex">
          <ChannelIcon slackChannel={slackChannel} />
          {slackChannel.kind === "im" && slackChannel.user && (
            <PresenceDot
              state={presence[slackChannel.user]}
              className="!-bottom-[3px] !-right-[4px] !h-[9px] !w-[9px] !border-[1.5px] !ring-[1.5px]"
            />
          )}
        </span>
      </span>
      <span className="min-w-0 flex-1 truncate">{mpimName(slackChannel)}</span>
      {!!slackChannel.mentions && (
        <span className="sk-badge" title="Mentions">
          {slackChannel.mentions}
        </span>
      )}
    </button>
  );
}
