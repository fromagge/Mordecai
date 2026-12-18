import { ChevronRight, Flag, ListTree } from "lucide-react";
import type { JiraTransition } from "@/types";
import { cn } from "@/lib/util";
import { IssueTypeIcon, PriorityIcon } from "@/features/jira";
import { type BoardIssue } from "@/types/jiraBoard";
import { cat } from "./boardFormat";
import { EpicTag, Person } from "./Person";
import { StatusMenu } from "./StatusMenu";

export function Row({
  i,
  nodeId,
  onOpen,
  onMoved,
  depth = 0,
  expander,
}: {
  i: BoardIssue;
  nodeId: string;
  onOpen: () => void;
  onMoved: (jiraTransition: JiraTransition) => void;
  depth?: number;
  expander?: { open: boolean; toggle: () => void };
}) {
  const done = cat(i) === "done";
  return (
    <div
      className={cn(
        "group flex min-h-[2.5rem] items-center gap-2 border-b border-[var(--jr-line)] pr-3 " +
          "last:border-b-0 hover:bg-[var(--jr-hover)]",
        i.flagged && "bg-[var(--jr-flag)] hover:bg-[rgba(232,86,72,0.17)]",
      )}
      style={{ paddingLeft: 8 + depth * 24 }}
    >
      <span className="flex w-5 shrink-0 justify-center">
        {expander && (
          <button
            className={
              "flex h-5 w-5 items-center justify-center rounded text-[var(--jr-muted)] " +
              "hover:bg-white/[0.08]"
            }
            aria-label={expander.open ? "Hide subtasks" : "Show subtasks"}
            aria-expanded={expander.open}
            onClick={expander.toggle}
          >
            <ChevronRight
              size={14}
              className={cn("transition-transform", expander.open && "rotate-90")}
            />
          </button>
        )}
      </span>
      <IssueTypeIcon type={i.issue.type} />
      <button
        className="flex min-w-[12rem] flex-1 items-center gap-2.5 text-left"
        onClick={onOpen}
        title={i.issue.summary}
      >
        <span
          className={cn(
            "jr-c-key w-[6.5rem] shrink-0 text-[0.875rem] text-[var(--jr-text)]",
            done && "line-through",
          )}
        >
          {i.issue.key}
        </span>
        <span className="truncate text-[0.875rem] text-[var(--jr-strong)]">{i.issue.summary}</span>
      </button>
      {!!i.subtasks && (
        <span
          className="jr-c-extra shrink-0 text-[var(--jr-muted)]"
          title={`${i.subtasks} subtasks`}
        >
          <ListTree size={15} />
        </span>
      )}
      <span className="jr-c-version flex w-28 shrink-0 justify-end">
        {i.versions?.[0] && (
          <span
            className={
              "truncate rounded-[3px] border border-[var(--jr-line)] px-1 text-3xs " +
              "leading-[1.15rem] text-[var(--jr-strong)]"
            }
            title={i.versions.join(", ")}
          >
            {i.versions[0]}
          </span>
        )}
      </span>
      <span className="jr-c-epic flex w-36 shrink-0">{i.epic && <EpicTag epic={i.epic} />}</span>
      <span className="flex w-[7.5rem] shrink-0 justify-start">
        <StatusMenu item={i} nodeId={nodeId} onMoved={onMoved} />
      </span>
      <span className="jr-c-extra flex w-4 shrink-0 justify-center">
        {i.flagged && (
          <Flag size={14} className="fill-[#e2483d] text-[#e2483d]" aria-label="Flagged" />
        )}
      </span>
      <span className="jr-points w-7" title="Story points">
        {i.points ?? "-"}
      </span>
      <PriorityIcon priority={i.issue.priority} />
      <Person name={i.issue.assignee} image={i.assignee_avatar} />
    </div>
  );
}
