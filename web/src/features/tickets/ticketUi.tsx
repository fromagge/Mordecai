import { Bug, CheckSquare, Hammer, Sparkles } from "lucide-react";
import type { TicketColumn, TicketPriority, TicketType, WorkTicket } from "@/types";
import { cn } from "@/lib/util";

export const COLUMNS: { id: TicketColumn; label: string }[] = [
  { id: "backlog", label: "Backlog" },
  { id: "ready", label: "Ready" },
  { id: "in_progress", label: "In progress" },
  { id: "done", label: "Done" },
];
export const TYPES: TicketType[] = ["bug", "feature", "task", "chore"];
export const PRIORITIES: TicketPriority[] = ["low", "medium", "high", "urgent"];

export const blobUrl = (id: string) =>
  id.startsWith("data:") || id.startsWith("blob:") ? id : `/api/images/${id}`;

export const byPosition = (first: WorkTicket, second: WorkTicket) =>
  first.position - second.position || second.created_at.localeCompare(first.created_at);

const TYPE_STYLE: Record<TicketType, { icon: typeof Bug; color: string }> = {
  bug: { icon: Bug, color: "#e5493a" },
  feature: { icon: Sparkles, color: "#63ba3c" },
  task: { icon: CheckSquare, color: "#4fade6" },
  chore: { icon: Hammer, color: "#a9abaf" },
};

export function TypeIcon({ type, size = 14 }: { type: TicketType; size?: number }) {
  const style = TYPE_STYLE[type] ?? TYPE_STYLE.task;
  const Icon = style.icon;
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-[3px] p-0.5 text-white"
      style={{ background: style.color }}
      title={type}
      role="img"
      aria-label={type}
    >
      <Icon size={size - 4} />
    </span>
  );
}

const PRIORITY_COLOR: Record<TicketPriority, string> = {
  low: "#5eaeef",
  medium: "#e8a23e",
  high: "#ef6859",
  urgent: "#e5493a",
};

export function PriorityMark({ priority }: { priority: TicketPriority }) {
  const bars = { low: 1, medium: 2, high: 3, urgent: 4 }[priority] ?? 2;
  return (
    <span
      className="inline-flex h-3.5 shrink-0 items-end gap-px"
      role="img"
      aria-label={`${priority} priority`}
      title={`${priority} priority`}
    >
      {[0, 1, 2, 3].map((index) => (
        <span
          key={index}
          className={cn("w-[3px] rounded-[1px]", index >= bars && "opacity-20")}
          style={{ height: 4 + index * 3, background: PRIORITY_COLOR[priority] }}
        />
      ))}
    </span>
  );
}

export const control =
  "h-8 min-w-0 rounded-lg border border-[rgba(227,228,242,0.24)] bg-transparent px-2 " +
  "text-xs text-[var(--jr-text)] outline-none focus:border-[var(--jr-link)] " +
  "max-md:h-10 [&>option]:bg-[#2b2c2f]";
