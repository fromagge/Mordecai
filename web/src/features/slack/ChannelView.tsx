import { Conversation } from "./Conversation";
import { type SlackChannel } from "@/types/slackConversation";
import { ReactCtx } from "./slackContext";

interface ChannelViewProps {
  active: SlackChannel | undefined;
  nodeId: string;
  refresh: number;
  threadTs?: string;
  onBack: (() => void) | undefined;
  onThread: (slackMessage: { ts: string; thread_ts?: string }) => void;
  onChat: (slackMessage: { ts: string; user_name?: string; user?: string; text: string }) => void;
  onLink: (
    slackMessage: { ts: string; user_name?: string; user?: string; text: string },
    kind: "open" | "copy",
  ) => void;
  onSend: (text: string) => Promise<void>;
}

export function ChannelView({
  active,
  nodeId,
  refresh,
  threadTs,
  onBack,
  onThread,
  onChat,
  onLink,
  onSend,
}: ChannelViewProps) {
  if (!active) return null;

  return (
    <ReactCtx.Provider value={{ nodeId, channel: active.id }}>
      <Conversation
        key={`${nodeId}:${active.id}`}
        nodeId={nodeId}
        channel={active}
        refresh={refresh}
        openThread={threadTs}
        onBack={onBack}
        onThread={onThread}
        onChat={onChat}
        onLink={onLink}
        onSend={onSend}
      />
    </ReactCtx.Provider>
  );
}
