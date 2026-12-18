import { useMemo, useState } from "react";
import { AlertTriangle, Image as ImageIcon, Kanban, Loader2, Mic, Plus } from "lucide-react";
import { api } from "@/api/client";
import type { TicketColumn, WorkTicket } from "@/types";
import { toastError } from "@/components/ui/Dialogs";
import { Empty } from "@/components/ui/layout";
import { ProjectAvatar } from "@/components/ui/avatars";
import { useMedia } from "@/lib/media";
import { cn } from "@/lib/util";
import { useStore } from "@/store/storeContext";
import CaptureDialog from "./CaptureDialog";
import TicketDetail from "./TicketDetail";
import { COLUMNS, PriorityMark, TypeIcon, byPosition } from "./ticketUi";
import { clock } from "./useRecorder";

function Card({
  ticket,
  dragging,
  onOpen,
  onDrag,
  onHover,
}: {
  ticket: WorkTicket;
  dragging: boolean;
  onOpen: () => void;
  onDrag: (id: string | null) => void;
  onHover: (event: React.DragEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      data-testid="ticket-card"
      data-key={ticket.key}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", ticket.id);
        event.dataTransfer.effectAllowed = "move";
        onDrag(ticket.id);
      }}
      onDragEnd={() => onDrag(null)}
      onDragOver={onHover}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter") onOpen();
      }}
      className={cn(
        "block w-full cursor-pointer rounded-lg bg-[var(--jr-card)] p-3 text-left " +
          "shadow-[0_1px_0_rgba(1,4,4,.5)] transition-colors hover:bg-[var(--jr-card-hover)]",
        dragging && "opacity-40",
      )}
    >
      {ticket.status === "processing" ? (
        <p className="flex items-center gap-1.5 text-[0.875rem] leading-5 text-[var(--jr-muted)]">
          <Loader2 size={13} className="shrink-0 animate-spin" />
          <span>Processing…</span>
        </p>
      ) : (
        <p className="line-clamp-3 text-[0.875rem] leading-5 text-[var(--jr-text)]">
          {ticket.title}
        </p>
      )}
      {ticket.status === "processing" && (
        <p className="mt-1 line-clamp-2 text-xs text-[var(--jr-muted)]">{ticket.title}</p>
      )}
      {ticket.status === "failed" && (
        <p className="mt-1.5 flex items-center gap-1 text-xs text-err">
          <AlertTriangle size={12} />
          Processing failed
        </p>
      )}
      <div className="mt-2 flex items-center gap-2 text-[var(--jr-muted)]">
        <TypeIcon type={ticket.type} />
        <span className="text-xs font-medium leading-4">{ticket.key}</span>
        <span className="flex-1" />
        {ticket.audio_count > 0 && (
          <span
            className="inline-flex items-center gap-0.5 text-xs"
            title={`${ticket.audio_count} voice note${ticket.audio_count > 1 ? "s" : ""}`}
          >
            <Mic size={12} />
            {clock(ticket.audio_seconds)}
          </span>
        )}
        {ticket.image_count > 0 && (
          <span
            className="inline-flex items-center gap-0.5 text-xs"
            title={`${ticket.image_count} screenshot${ticket.image_count > 1 ? "s" : ""}`}
          >
            <ImageIcon size={12} />
            {ticket.image_count}
          </span>
        )}
        {ticket.status === "ready" && <PriorityMark priority={ticket.priority} />}
      </div>
    </div>
  );
}

export default function TicketsPage({ projectId }: { projectId: string }) {
  const { state } = useStore();
  const project = state.projects.find((item) => item.id === projectId);
  const [capture, setCapture] = useState<"" | "new" | "record">("");
  const [openId, setOpenId] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ column: TicketColumn; index: number } | null>(null);
  const phone = useMedia("(max-width: 767px)");
  const [picked, setTab] = useState<TicketColumn | null>(null);

  const mine = useMemo(
    () => state.work_tickets.filter((ticket) => ticket.project_id === projectId),
    [state.work_tickets, projectId],
  );
  const byColumn = useMemo(() => {
    const out: Record<TicketColumn, WorkTicket[]> = {
      backlog: [],
      ready: [],
      in_progress: [],
      done: [],
    };
    for (const ticket of [...mine].sort(byPosition)) out[ticket.column]?.push(ticket);
    return out;
  }, [mine]);

  // Phones show one column; until one is picked, open where the work is.
  const tab =
    picked ??
    (["backlog", "ready", "in_progress"] as const).find((id) => byColumn[id].length > 0) ??
    "backlog";

  if (!project) return <Empty icon={Kanban} title="Project not found" />;

  const drop = (column: TicketColumn, index: number) => {
    const id = dragging;
    setDragging(null);
    setOver(null);
    if (!id) return;
    const from = byColumn[column].findIndex((ticket) => ticket.id === id);
    const position = from >= 0 && from < index ? index - 1 : index;
    if (from === position) return;
    api.updateWorkTicket(projectId, id, { column, position }).catch(toastError);
  };

  return (
    <div className="jira flex h-full min-h-0 flex-col" data-testid="tickets">
      <div className="shrink-0 px-5 pt-4 max-md:px-3">
        <div className="flex flex-wrap items-center gap-2">
          <ProjectAvatar pick={project} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold text-[var(--jr-strong)]">Tickets</h1>
            <p className="truncate text-xs text-[var(--jr-muted)]">
              {project.name} · record, paste screenshots, get a ticket that is ready to go
            </p>
          </div>
          <button className="jr-btn" onClick={() => setCapture("record")}>
            <span className="h-2 w-2 rounded-full bg-err" />
            Record
          </button>
          <button className="jr-btn" data-on="true" onClick={() => setCapture("new")}>
            <Plus size={13} />
            New
          </button>
        </div>
      </div>
      {phone && (
        <div
          role="tablist"
          aria-label="Ticket columns"
          className="mx-3 mt-3 grid shrink-0 grid-cols-4 gap-1 rounded-lg bg-[var(--jr-col)] p-1"
        >
          {COLUMNS.map((column) => (
            <button
              key={column.id}
              role="tab"
              aria-selected={tab === column.id}
              onClick={() => setTab(column.id)}
              className={cn(
                "flex min-w-0 flex-col items-center rounded-md px-1 py-1.5 text-[0.6875rem] " +
                  "font-semibold uppercase tracking-wide text-[var(--jr-muted)] transition-colors",
                tab === column.id && "bg-white/[0.1] text-[var(--jr-strong)]",
              )}
            >
              <span className="w-full truncate text-center">{column.label}</span>
              <span className="text-sm font-semibold normal-case tabular-nums">
                {byColumn[column.id].length}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-5 py-4 max-md:px-3 max-md:py-3">
        <div className="flex min-w-full gap-2">
          {(phone ? COLUMNS.filter((column) => column.id === tab) : COLUMNS).map((column) => {
            const list = byColumn[column.id];
            const active = over?.column === column.id;
            return (
              <div
                key={column.id}
                className="flex min-w-[13.5rem] flex-1 basis-0 flex-col"
                data-column={column.id}
              >
                <div
                  className={cn(
                    "mb-2 flex items-center gap-2 px-1.5 text-xs font-semibold uppercase " +
                      "tracking-wide text-[var(--jr-muted)]",
                    phone && "hidden",
                  )}
                >
                  {column.label}
                  <span className="rounded bg-white/[0.08] px-1 text-[var(--jr-strong)]">
                    {list.length}
                  </span>
                </div>
                <div
                  data-testid={`column-${column.id}`}
                  onDragOver={(event) => {
                    if (!dragging) return;
                    event.preventDefault();
                    if (event.target === event.currentTarget)
                      setOver({ column: column.id, index: list.length });
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node))
                      setOver((value) => (value?.column === column.id ? null : value));
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    drop(column.id, over?.column === column.id ? over.index : list.length);
                  }}
                  className={cn(
                    "flex min-h-[8rem] w-full flex-1 flex-col gap-1.5 rounded-xl " +
                      "bg-[var(--jr-col)] p-1.5 transition-colors",
                    active && "bg-[#1c2b42] outline outline-2 outline-[#579dff]/60",
                  )}
                >
                  {list.map((ticket, index) => (
                    <Card
                      key={ticket.id}
                      ticket={ticket}
                      dragging={dragging === ticket.id}
                      onOpen={() => setOpenId(ticket.id)}
                      onDrag={setDragging}
                      onHover={(event) => {
                        if (!dragging) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const box = event.currentTarget.getBoundingClientRect();
                        const after = event.clientY > box.top + box.height / 2;
                        setOver({ column: column.id, index: index + (after ? 1 : 0) });
                      }}
                    />
                  ))}
                  {list.length === 0 && (
                    <p className="px-2 py-4 text-center text-xs text-[var(--jr-muted)]">
                      {column.id === "backlog"
                        ? "Nothing waiting"
                        : phone
                          ? "Nothing here"
                          : "Drop tickets here"}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {mine.length === 0 && (
          <p className="py-6 text-center text-xs text-[var(--jr-muted)]">
            No tickets yet. Press Record or New to capture the first one.
          </p>
        )}
      </div>
      {capture && (
        <CaptureDialog
          projectId={projectId}
          autoRecord={capture === "record"}
          onClose={() => setCapture("")}
        />
      )}
      {openId && mine.some((ticket) => ticket.id === openId) && (
        <TicketDetail projectId={projectId} ticketId={openId} onClose={() => setOpenId("")} />
      )}
    </div>
  );
}
