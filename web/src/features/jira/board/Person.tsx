import { useState } from "react";
import { cn } from "@/lib/util";
import { Avatar } from "@/features/jira";
import { type Epic } from "@/types/jiraBoard";
import { epicColor } from "@/features/jira/board/boardFormat";

export function Person({
  name,
  image,
  size = 24,
}: {
  name?: string;
  image?: string;
  size?: 16 | 24 | 32;
}) {
  const [bad, setBad] = useState(false);
  return image && !bad ? (
    <img
      src={image}
      alt={name}
      title={name}
      referrerPolicy="no-referrer"
      onError={() => setBad(true)}
      className="jr-av shrink-0 rounded-full object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <span className="jr-av inline-flex shrink-0">
      <Avatar name={name} size={size} />
    </span>
  );
}
export function EpicTag({ epic, className }: { epic: Epic; className?: string }) {
  const epicColorItem = epicColor(epic);
  return (
    <span
      title={epic.name}
      className={cn(
        "inline-flex h-5 min-w-0 max-w-full items-center gap-1 rounded border px-[0.1875rem] " +
          "text-xs leading-4 text-[var(--jr-text)]",
        className,
      )}
      style={{ borderColor: `${epicColorItem}99` }}
    >
      <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: epicColorItem }} />
      <span className="truncate">{epic.name}</span>
    </span>
  );
}
