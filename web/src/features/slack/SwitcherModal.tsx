import { X, Users } from "lucide-react";
import { cn } from "@/lib/util";
import { type SlackChannel, type SlackPerson } from "@/types/slackConversation";
import { ChannelIcon } from "./Avatars";
import { Photo } from "./Avatars";
import { personName, mpimName } from "./conversationNames";
import { Modal } from "@/components/ui/Dialogs";

interface SwitcherModalProps {
  switcher: boolean;
  switchQuery: string;
  switchIndex: number;
  switchResults: SlackChannel[];
  switchPeople: SlackPerson[];
  onClose: () => void;
  onQueryChange: (query: string) => void;
  onIndexChange: (index: number) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onOpenChannel: (channel: SlackChannel) => void;
  onOpenPerson: (person: SlackPerson) => void;
}

export function SwitcherModal({
  switcher,
  switchQuery,
  switchIndex,
  switchResults,
  switchPeople,
  onClose,
  onQueryChange,
  onIndexChange,
  onKeyDown,
  onOpenChannel,
  onOpenPerson,
}: SwitcherModalProps) {
  if (!switcher) return null;

  const total = switchResults.length + switchPeople.length;

  return (
    <Modal label="Jump to conversation" onClose={onClose} width={520}>
      <div className="p-3">
        <input
          autoFocus
          aria-label="Jump to conversation"
          placeholder="Find a channel, DM or person"
          className="input w-full"
          value={switchQuery}
          onChange={(event) => {
            onQueryChange(event.target.value);
            onIndexChange(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="border-t border-line p-2">
        {switchResults.map((switchResult, i) => (
          <button
            key={switchResult.id}
            className={cn(
              "list-row w-full text-left max-md:min-h-11",
              i === switchIndex && "bg-accent/15 text-zinc-100",
            )}
            onClick={() => {
              onOpenChannel(switchResult);
              onClose();
            }}
          >
            <ChannelIcon slackChannel={switchResult} />
            <span className="flex-1 truncate">{mpimName(switchResult)}</span>
            {!!switchResult.mentions && (
              <span className="count bg-accent/90 text-white">{switchResult.mentions}</span>
            )}
          </button>
        ))}
        {switchPeople.map((slackPerson, i) => (
          <button
            key={slackPerson.id}
            className={cn(
              "list-row w-full text-left max-md:min-h-11",
              switchResults.length + i === switchIndex && "bg-accent/15 text-zinc-100",
            )}
            onClick={() => {
              onOpenPerson(slackPerson);
              onClose();
            }}
          >
            <Photo
              name={personName(slackPerson)}
              image={slackPerson.image_48}
              className="h-4 w-4 !rounded-[4px] text-[0.5rem]"
            />
            <span className="flex-1 truncate">{personName(slackPerson)}</span>
            <span className="truncate text-xs text-ink-3">{slackPerson.name}</span>
          </button>
        ))}
        {!switchResults.length && !switchPeople.length && (
          <p className="p-4 text-sm text-ink-3">No conversations or people found</p>
        )}
      </div>
    </Modal>
  );
}
