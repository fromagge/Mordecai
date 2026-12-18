import { ProfilePane } from "./ProfilePane";
import { type SlackChannel, type SlackPerson } from "@/types/slackConversation";

interface ProfileViewProps {
  profile: { user: string; name: string; image?: string } | null;
  nodeId: string;
  channels: SlackChannel[] | null;
  mobile: boolean;
  onClose: () => void;
  onOpenChannel: (channel: SlackChannel) => void;
  onOpenPerson: (person: SlackPerson) => void;
}

export function ProfileView({
  profile,
  nodeId,
  channels,
  mobile,
  onClose,
  onOpenChannel,
  onOpenPerson,
}: ProfileViewProps) {
  if (!profile) return null;

  return (
    <ProfilePane
      nodeId={nodeId}
      who={profile}
      channels={channels ?? []}
      onClose={onClose}
      onOpen={onOpenChannel}
      onPerson={onOpenPerson}
    />
  );
}
