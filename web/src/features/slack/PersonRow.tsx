import { Users } from "lucide-react";
import { type SlackPerson } from "@/types/slackConversation";
import { Photo } from "./Avatars";
import { personName } from "./conversationNames";

interface PersonRowProps {
  person: SlackPerson;
  onClick: (person: SlackPerson) => void;
  onClearFind: () => void;
}

export function PersonRow({ person, onClick, onClearFind }: PersonRowProps) {
  return (
    <button
      key={person.id}
      onClick={() => {
        onClick(person);
        onClearFind();
      }}
      title={`Message ${personName(person)}`}
      className="sk-row w-full !gap-[5px] !pl-6 max-md:min-h-11"
    >
      <span className="flex w-5 shrink-0 justify-center">
        <Photo
          name={personName(person)}
          image={person.image_48}
          className="h-4 w-4 !rounded-[4px] text-[0.5rem]"
        />
      </span>
      <span className="min-w-0 flex-1 truncate">{personName(person)}</span>
      {person.name && person.name !== personName(person) && (
        <span className="truncate text-3xs opacity-60">{person.name}</span>
      )}
    </button>
  );
}

export function PeopleSectionHeader() {
  return (
    <div
      className={
        "flex h-7 items-center gap-[5px] pl-2 text-[0.9375rem] font-medium " +
        "text-[var(--sk-side-text)]"
      }
    >
      <span className="flex w-5 shrink-0 justify-center">
        <Users size={15} />
      </span>
      People
    </div>
  );
}
