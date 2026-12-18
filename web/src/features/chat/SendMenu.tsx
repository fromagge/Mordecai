import { Forward, Mail } from "lucide-react";
import type { Session } from "@/types";
import { isLive, primaryTicket } from "@/lib/tree";
import { type MenuItem } from "@/components/ui/ContextMenu";
import { useStore } from "@/store/storeContext";
import { backgroundLabel, statusLabel } from "@/components/ui/status";

export type SendToTab = (text: string, anchor: HTMLElement) => void;
export function SendAction({ text, onSend }: { text: string; onSend?: SendToTab }) {
  if (!onSend) return null;
  return (
    <button
      title="Send to tab…"
      aria-label="Send to tab"
      className={
        "icon-btn absolute -top-3 right-0 h-6 w-auto gap-1 border " +
        "border-line-strong bg-overlay px-1.5 font-sans text-2xs opacity-0 " +
        "shadow-pop transition-opacity group-hover/msg:opacity-100 " +
        "focus-visible:opacity-100 max-md:hidden"
      }
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => onSend(text, event.currentTarget)}
    >
      <Forward size={11} />
      Send to tab…
    </button>
  );
}
export function sendTargets(
  ctx: ReturnType<typeof useStore>,
  sessionItem: Session,
  send: (target: Session | null) => void,
): MenuItem[] {
  const ticket = primaryTicket(sessionItem);
  const open = ctx.tabs
    .filter((tab) => tab.kind === "session" && tab.id !== sessionItem.id)
    .map((tab) => ctx.session(tab.id))
    .filter((session): session is Session => !!session && !session.archived);
  const openIds = new Set(open.map((session) => session.id));
  const related = ctx.state.sessions
    .filter(
      (session) =>
        session.id !== sessionItem.id &&
        !openIds.has(session.id) &&
        !session.archived &&
        session.project_id === sessionItem.project_id &&
        ((ticket && (session.ticket_keys ?? []).includes(ticket)) ||
          (sessionItem.workstream_id && session.workstream_id === sessionItem.workstream_id)),
    )
    .sort((first, second) => Number(isLive(second)) - Number(isLive(first)))
    .slice(0, 8);
  const item = (session: Session): MenuItem => ({
    label: session.title,
    hint:
      session.status === "running"
        ? "Running"
        : statusLabel[session.status] +
          (session.status === "idle" && session.background_tasks
            ? ` · ${backgroundLabel(session.background_tasks)}`
            : ""),
    onSelect: () => send(session),
  });
  const workstreamItem = ctx.workstream(sessionItem.workstream_id);
  return [
    ...(open.length
      ? [{ type: "header", label: "Open tabs" } as MenuItem, ...open.slice(0, 10).map(item)]
      : []),
    ...(related.length
      ? [{ type: "header", label: "Related chats" } as MenuItem, ...related.map(item)]
      : []),
    ...(!open.length && !related.length
      ? [{ type: "header", label: "No other chats open" } as MenuItem]
      : []),
    ...(workstreamItem || ticket
      ? [
          { type: "separator" } as MenuItem,
          {
            label: `Everyone in ${workstreamItem?.name ?? ticket}`,
            icon: Mail,
            onSelect: () => send(null),
          } as MenuItem,
        ]
      : []),
  ];
}
