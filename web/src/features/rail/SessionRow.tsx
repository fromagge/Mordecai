import { memo, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Download, Hourglass, Loader2, Mail, MoreHorizontal, Star } from "lucide-react";
import type { Session } from "@/types";
import { sessionTime, shortAgo } from "@/lib/tree";
import { cn } from "@/lib/util";
import { Row, Slot } from "./RailRow";
import { Count, StatusDot, backgroundLabel } from "@/components/ui/status";

export const SessionRow = memo(function SessionRow({
  session: session,
  depth,
  part,
  task,
  active,
  selected,
  perms,
  unread,
  now,
  waitLabel,
  onClick,
  onMenu,
  onStar,
  onDragStart,
  sub,
}: {
  session: Session;
  depth: number;
  /** Set on a chat continued from another: 2 for a child, 3 for a grandchild. */
  part?: number;
  /** A task chat of a split plan: nested like a part, without the "Part N" label. */
  task?: boolean;
  active: boolean;
  selected: boolean;
  perms: number;
  unread: boolean;
  now: number;
  /** "Transcribing… (2nd in queue)" and the like, for a chat that has not started yet. */
  waitLabel?: string;
  onClick: (event: RMouseEvent, session: Session) => void;
  onMenu: (event: RMouseEvent, session: Session) => void;
  onStar: (session: Session) => void;
  onDragStart: (event: React.DragEvent, session: Session) => void;
  /** Optional second line under the title, e.g. the project name in a cross-project list. */
  sub?: ReactNode;
}) {
  const asleep = session.status === "sleeping" || session.status === "exited";
  return (
    <Row
      gutter
      depth={depth}
      className={sub ? "!h-auto py-1.5" : undefined}
      active={active}
      selected={selected}
      dim={asleep || session.archived}
      onContextMenu={(event) => onMenu(event, session)}
      draggable
      onDragStart={(event) => onDragStart(event, session)}
      data-session={session.id}
      aria-selected={selected || undefined}
    >
      {part && (
        <span
          aria-hidden
          className={
            "pointer-events-none absolute inset-y-0 w-px bg-white/[0.12] " +
            "left-[calc(var(--pl)-14px+8px)] max-[900px]:left-[calc(var(--pl)-14px+8px+var(--ex))]"
          }
        />
      )}
      <Slot>
        <StatusDot
          status={session.status}
          background={session.background_tasks}
          label={waitLabel || undefined}
        />
      </Slot>
      {sub ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <Link
            to={`/s/${session.id}`}
            draggable={false}
            onClick={(event) => onClick(event, session)}
            title={session.title}
            className="truncate"
          >
            {session.title}
          </Link>
          <span className="truncate text-2xs leading-tight text-ink-4">{sub}</span>
        </div>
      ) : (
        <Link
          to={`/s/${session.id}`}
          draggable={false}
          onClick={(event) => onClick(event, session)}
          title={session.summary ? `${session.title}\n\n${session.summary}` : session.title}
          className={cn("min-w-0 flex-1 truncate", session.archived && "italic")}
        >
          {session.title}
        </Link>
      )}
      {part && !task && (
        <span
          title={`Part ${part}: continued from an earlier chat`}
          className="shrink-0 whitespace-nowrap text-3xs text-ink-4"
        >
          Part {part}
        </span>
      )}
      {waitLabel && (
        <span title={waitLabel} className="min-w-0 max-w-[45%] shrink truncate text-3xs text-ink-3">
          {waitLabel}
        </span>
      )}
      {session.analysis_status === "running" && (
        <Loader2 size={11} className="shrink-0 animate-spin text-ink-3" aria-label="Analyzing" />
      )}
      {session.source === "imported" && (
        <Download
          size={11}
          className="shrink-0 text-ink-4"
          aria-label="Imported from CLI history"
        />
      )}
      {(session.notes_waiting ?? 0) > 0 && (
        <span
          title={`${session.notes_waiting} note${
            session.notes_waiting! > 1 ? "s" : ""
          } from other tabs waiting`}
          className="flex shrink-0 items-center gap-0.5 text-3xs text-accent"
        >
          <Mail size={11} />
          {session.notes_waiting}
        </span>
      )}
      {session.status === "idle" && (session.background_tasks ?? 0) > 0 && (
        <span
          title={`${backgroundLabel(session.background_tasks!)} running`}
          className="flex shrink-0 items-center gap-0.5 text-3xs text-info"
        >
          <Hourglass size={11} />
          {session.background_tasks}
        </span>
      )}
      <Count
        count={perms}
        tone="amber"
        title={`${perms} pending approval${perms > 1 ? "s" : ""}`}
      />
      {unread && !perms && (
        <span title="New activity" className="h-1.5 w-1.5 shrink-0 rounded-full bg-info" />
      )}
      <button
        aria-label={session.starred ? "Unstar" : "Star"}
        aria-pressed={!!session.starred}
        title={session.starred ? "Unstar" : "Star"}
        className={cn(
          "icon-btn h-5 w-5 shrink-0",
          session.starred ? "flex" : "hidden group-hover:flex [@media(pointer:coarse)]:hidden",
        )}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onStar(session);
        }}
      >
        <Star
          size={12}
          className={session.starred ? "fill-amber-400 text-amber-400" : "text-ink-3"}
        />
      </button>
      <span
        title={new Date(sessionTime(session)).toLocaleString()}
        className={
          "w-8 shrink-0 whitespace-nowrap text-right font-mono text-3xs text-ink-4 " +
          "group-hover:hidden"
        }
      >
        {shortAgo(sessionTime(session), now)}
      </span>
      <button
        aria-label="Chat actions"
        className="icon-btn hover-reveal hidden h-5 w-5 group-hover:flex"
        onClick={(event) => {
          event.preventDefault();
          onMenu(event, session);
        }}
      >
        <MoreHorizontal size={13} />
      </button>
    </Row>
  );
});
