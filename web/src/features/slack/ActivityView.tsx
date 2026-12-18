import { ActivityFeed } from "./ActivityFeed";
import { type SlackChannel } from "@/types/slackConversation";

interface ActivityViewProps {
  nodeId: string;
  meName: string | undefined;
  layout: "list" | "cards";
  setLayout: (kind: "list" | "cards") => void;
  chanById: (id: string) => SlackChannel | undefined;
  selectedThread: { channel: string; ts: string; messages: { ts: string }[] } | null;
  onOpen: (channel: string, ts: string) => void;
  onBack: (() => void) | undefined;
  onChat: (
    label: string,
    channel: string,
    slackMessage: { ts: string; user_name?: string; user?: string; text: string },
  ) => void;
}

export function ActivityView({
  nodeId,
  meName,
  layout,
  setLayout,
  chanById,
  selectedThread,
  onOpen,
  onBack,
  onChat,
}: ActivityViewProps) {
  return (
    <ActivityFeed
      key={nodeId}
      nodeId={nodeId}
      me={meName}
      layout={layout}
      setLayout={setLayout}
      chanById={chanById}
      selected={selectedThread}
      onOpen={onOpen}
      onBack={onBack}
      onChat={onChat}
    />
  );
}
