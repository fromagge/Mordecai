import { ThreadsFeed } from "./ThreadsFeed";
import { type SlackChannel } from "@/types/slackConversation";

interface ThreadsViewProps {
  nodeId: string;
  channels: SlackChannel[];
  onOpen: (channel: SlackChannel, slackMessage: { ts: string }) => void;
  onBack: (() => void) | undefined;
}

export function ThreadsView({ nodeId, channels, onOpen, onBack }: ThreadsViewProps) {
  return (
    <ThreadsFeed nodeId={nodeId} channels={channels.slice(0, 15)} onOpen={onOpen} onBack={onBack} />
  );
}
