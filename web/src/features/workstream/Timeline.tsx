import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Loader2, MessageSquare, MoreHorizontal } from "lucide-react";
import type { Session } from "@/types";
import { type Store } from "@/lib/actions/actionHelpers";
import { primaryTicket, sessionTime, shortAgo } from "@/lib/tree";
import { cn } from "@/lib/util";
import { menuAt, menuBelow } from "@/components/ui/ContextMenu";
import { JiraIcon } from "@/components/ui/BrandIcons";
import { sessionMenu } from "@/lib/actions/sessionActions";
import { Empty } from "@/components/ui/layout";
import { StatusDot } from "@/components/ui/status";

const dayLabel = (ms: number) => {
  const date = new Date(ms),
    dateItem = new Date();
  const currentDate = new Date();
  currentDate.setDate(dateItem.getDate() - 1);
  if (date.toDateString() === dateItem.toDateString()) return "Today";
  if (date.toDateString() === currentDate.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: date.getFullYear() === dateItem.getFullYear() ? undefined : "numeric",
  });
};
export function Timeline({
  ctx: ctx,
  sessions,
  showTicket = true,
}: {
  ctx: Store;
  sessions: Session[];
  showTicket?: boolean;
}) {
  const days = useMemo(() => {
    const out: { label: string; items: Session[] }[] = [];
    for (const session of [...sessions].sort(
      (first, second) => sessionTime(second) - sessionTime(first),
    )) {
      const label = dayLabel(sessionTime(session));
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(session);
      else out.push({ label, items: [session] });
    }
    return out;
  }, [sessions]);
  if (!sessions.length)
    return (
      <Empty icon={MessageSquare} title="No chats yet">
        Start one here, or move chats in from the sidebar (right-click → Move to workstream).
      </Empty>
    );
  return (
    <div className="space-y-4">
      {days.map((day) => (
        <div key={day.label}>
          <div className="section-title mb-1 px-2">{day.label}</div>
          <ul className="space-y-px">
            {day.items.map((item) => {
              const tk = primaryTicket(item);
              return (
                <li
                  key={item.id}
                  onContextMenu={(event) => menuAt(event, sessionMenu(ctx, item))}
                  className={cn(
                    "group rounded-md px-2 py-1.5 transition-colors hover:bg-white/[0.04]",
                    item.archived && "opacity-60",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <StatusDot status={item.status} />
                    <Link
                      to={`/s/${item.id}`}
                      className="min-w-0 flex-1 truncate text-sm text-ink hover:text-white"
                    >
                      {item.title}
                    </Link>
                    {showTicket && tk && (
                      <Link
                        to={`/k/${encodeURIComponent(`${item.project_id}:${tk}`)}`}
                        title={`Ticket ${tk}`}
                        className={
                          "chip shrink-0 border border-line text-ink-2 " +
                          "hover:text-ink max-sm:hidden"
                        }
                      >
                        <JiraIcon size={10} />
                        {tk}
                      </Link>
                    )}
                    {item.analysis_status === "running" && (
                      <Loader2 size={11} className="animate-spin text-ink-3" />
                    )}
                    <span
                      title={new Date(sessionTime(item)).toLocaleString()}
                      className={
                        "shrink-0 whitespace-nowrap text-right font-mono " + "text-3xs text-ink-4"
                      }
                    >
                      {shortAgo(sessionTime(item))}
                    </span>
                    <button
                      aria-label="Chat actions"
                      className={
                        "icon-btn hover-reveal h-5 w-5 opacity-0 " +
                        "transition-opacity focus-visible:opacity-100 " +
                        "group-hover:opacity-100"
                      }
                      onClick={(event) => menuBelow(event.currentTarget, sessionMenu(ctx, item))}
                    >
                      <MoreHorizontal size={12} />
                    </button>
                  </div>
                  {item.summary && (
                    <div className="ml-4 mt-0.5 line-clamp-2 text-xs leading-snug text-ink-3">
                      {item.summary}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
