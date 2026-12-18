import { Flag, ListTree } from "lucide-react";
import { cn } from "@/lib/util";
import { IssueTypeIcon, PriorityIcon } from "@/features/jira";
import { type BoardIssue } from "@/types/jiraBoard";
import { EpicTag, Person } from "./Person";

export function Card({
  i,
  onOpen,
  dragging,
  onDrag,
  inStory,
}: {
  i: BoardIssue;
  onOpen: () => void;
  dragging: boolean;
  onDrag: (key: string | null) => void;
  inStory?: boolean;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      data-issue={i.issue.key}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", i.issue.key);
        event.dataTransfer.effectAllowed = "move";
        onDrag(i.issue.key);
      }}
      onDragEnd={() => onDrag(null)}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter") onOpen();
      }}
      className={cn(
        "block w-full cursor-pointer rounded-lg bg-[var(--jr-card)] p-3 text-left " +
          "shadow-[0_1px_0_rgba(1,4,4,.5)] transition-colors hover:bg-[var(--jr-card-hover)]",
        dragging && "opacity-40",
        i.flagged && "bg-[#3a2523] hover:bg-[#432a27]",
      )}
    >
      <p className="line-clamp-3 text-[0.875rem] leading-5 text-[var(--jr-text)]">
        {i.issue.summary}
      </p>
      {i.epic && !inStory && (
        <div className="mt-2">
          <EpicTag epic={i.epic} />
        </div>
      )}
      {(!!i.subtasks || i.flagged) && (
        <div className="mt-2 flex items-center gap-2 text-[var(--jr-muted)]">
          {!!i.subtasks && (
            <span
              className="inline-flex items-center gap-0.5 text-xs"
              title={`${i.subtasks} subtasks`}
            >
              <ListTree size={13} />
              {i.subtasks}
            </span>
          )}
          {i.flagged && (
            <Flag size={13} className="fill-[#e2483d] text-[#e2483d]" aria-label="Flagged" />
          )}
        </div>
      )}
      <div className="mt-2 flex items-center gap-1">
        <IssueTypeIcon type={i.issue.type} />
        <span className="text-xs font-medium leading-4 text-[var(--jr-muted)]">{i.issue.key}</span>
        <span className="flex-1" />
        {!!i.points && (
          <span className="jr-points" title="Story points">
            {i.points}
          </span>
        )}
        <PriorityIcon priority={i.issue.priority} />
        <Person name={i.issue.assignee} image={i.assignee_avatar} />
      </div>
    </div>
  );
}
