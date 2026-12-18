import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ChevronDown,
  Loader2,
  MessageSquarePlus,
  MessageSquare,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/api/client";
import type {
  TicketColumn,
  TicketPatch,
  TicketPriority,
  TicketType,
  WorkTicket,
  WorkTicketInput,
} from "@/types";
import Markdown from "@/components/ui/Markdown";
import { confirmDialog, toastError } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { ago } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";
import { Lightbox } from "@/features/chat/Lightbox";
import CaptureDialog from "./CaptureDialog";
import TicketInputs from "./TicketInputs";
import { COLUMNS, PRIORITIES, PriorityMark, TYPES, TypeIcon, control } from "./ticketUi";

const label = (value: string) =>
  value.replace("_", " ").replace(/^./, (first) => first.toUpperCase());

function Field({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-2xs text-[var(--jr-muted)]">
      {name}
      {children}
    </label>
  );
}

export default function TicketDetail({
  projectId,
  ticketId,
  onClose,
}: {
  projectId: string;
  ticketId: string;
  onClose: () => void;
}) {
  const store = useStore();
  const summary = store.state.work_tickets.find((item) => item.id === ticketId);
  const [detail, setDetail] = useState<WorkTicket | null>(null);
  const [title, setTitle] = useState("");
  const [labels, setLabels] = useState("");
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [zoom, setZoom] = useState("");
  const [busy, setBusy] = useState("");
  const stamp = summary?.updated_at;

  const load = useCallback(
    () => api.workTicket(projectId, ticketId).then(setDetail, () => {}),
    [projectId, ticketId],
  );
  useEffect(() => {
    load();
  }, [load, stamp]);
  useEffect(() => {
    if (!summary) return;
    setTitle(summary.title);
    setLabels(summary.labels.join(", "));
    if (!editing) setBody(summary.body_md);
  }, [summary?.updated_at, summary?.title, summary?.body_md]);
  useEffect(() => {
    const callback = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !zoom && !adding) onClose();
    };
    window.addEventListener("keydown", callback);
    return () => window.removeEventListener("keydown", callback);
  }, [onClose, zoom, adding]);

  if (!summary) return null;
  const ticket = summary;
  const inputs = detail?.inputs ?? [];
  const chat = ticket.session_id ? store.session(ticket.session_id) : undefined;
  const patch = (fields: TicketPatch) =>
    api.updateWorkTicket(projectId, ticketId, fields).catch(toastError);
  const run = (name: string, work: () => Promise<unknown>) => {
    setBusy(name);
    work()
      .catch(toastError)
      .finally(() => setBusy(""));
  };
  const startChat = () =>
    run("chat", async () => {
      const session = await api.startWorkTicketChat(projectId, ticketId);
      store.openTab({ kind: "session", id: session.id });
    });
  const remove = async () => {
    if (
      await confirmDialog({
        title: `Delete ${ticket.key}?`,
        body: ticket.title,
        confirmLabel: "Delete",
        danger: true,
      })
    ) {
      onClose();
      api.deleteWorkTicket(projectId, ticketId).catch(toastError);
    }
  };
  const processing = ticket.status === "processing";

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex justify-end bg-black/50 animate-fade-in"
      onMouseDown={onClose}
    >
      <aside
        role="dialog"
        aria-label={`Ticket ${ticket.key}`}
        data-testid="ticket-detail"
        onMouseDown={(event) => event.stopPropagation()}
        className={
          "jira flex h-full w-[38rem] max-w-full flex-col overflow-y-auto border-l " +
          "border-[var(--jr-line)] shadow-pop max-md:w-full"
        }
      >
        <header className="sticky top-0 z-10 flex items-center gap-2 bg-[var(--jr-bg)] px-5 py-3 max-md:px-3">
          <TypeIcon type={ticket.type} />
          <span className="text-sm font-medium text-[var(--jr-muted)]">{ticket.key}</span>
          <span className="flex-1" />
          <button className="jr-btn" disabled={processing || !!busy} onClick={startChat}>
            {busy === "chat" ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <MessageSquarePlus size={13} />
            )}
            Start chat
          </button>
          <button className="jr-btn w-8 justify-center px-0" aria-label="Close" onClick={onClose}>
            <X size={14} />
          </button>
        </header>

        <div className="space-y-4 px-5 pb-8 max-md:px-3">
          <input
            aria-label="Title"
            className={cn(
              "w-full rounded-lg border border-transparent bg-transparent px-2 py-1 -mx-2 " +
                "text-xl font-semibold text-[var(--jr-strong)] outline-none " +
                "hover:border-[var(--jr-line)] focus:border-[var(--jr-link)]",
            )}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => title.trim() && title !== ticket.title && patch({ title })}
          />

          {processing && (
            <div
              className="flex items-center gap-2 rounded-lg bg-white/[0.04] px-3 py-2 text-xs text-[var(--jr-text)]"
              data-testid="ticket-processing"
            >
              <Loader2 size={13} className="animate-spin" />
              {ticket.error || "Processing the voice note and screenshots…"}
            </div>
          )}
          {ticket.status === "failed" && (
            <div className="flex items-start gap-2 rounded-lg bg-err/10 px-3 py-2 text-xs text-err">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">
                Processing failed: {ticket.error || "unknown error"}
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field name="Type">
              <select
                className={control}
                value={ticket.type}
                onChange={(event) => patch({ type: event.target.value as TicketType })}
              >
                {TYPES.map((value) => (
                  <option key={value} value={value}>
                    {label(value)}
                  </option>
                ))}
              </select>
            </Field>
            <Field name="Priority">
              <select
                className={control}
                value={ticket.priority}
                onChange={(event) => patch({ priority: event.target.value as TicketPriority })}
              >
                {PRIORITIES.map((value) => (
                  <option key={value} value={value}>
                    {label(value)}
                  </option>
                ))}
              </select>
            </Field>
            <Field name="Column">
              <select
                className={control}
                aria-label="Column"
                value={ticket.column}
                onChange={(event) => patch({ column: event.target.value as TicketColumn })}
              >
                {COLUMNS.map((value) => (
                  <option key={value.id} value={value.id}>
                    {value.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field name="Labels">
              <input
                className={control}
                value={labels}
                placeholder="comma separated"
                onChange={(event) => setLabels(event.target.value)}
                onBlur={() => {
                  const next = labels
                    .split(",")
                    .map((value) => value.trim())
                    .filter(Boolean);
                  if (next.join(",") !== ticket.labels.join(",")) patch({ labels: next });
                }}
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--jr-muted)]">
            <PriorityMark priority={ticket.priority} />
            <span>Created {ago(ticket.created_at)}</span>
            {chat && (
              <Link
                to={`/s/${chat.id}`}
                className="inline-flex items-center gap-1 text-[var(--jr-link)] hover:underline"
                onClick={() => store.openTab({ kind: "session", id: chat.id })}
              >
                <MessageSquare size={12} />
                {chat.title}
              </Link>
            )}
            <span className="flex-1" />
            <button
              className="jr-btn"
              disabled={processing || !!busy}
              onClick={() => run("reprocess", () => api.reprocessWorkTicket(projectId, ticketId))}
            >
              <RefreshCw size={13} className={processing ? "animate-spin" : ""} />
              Reprocess
            </button>
            <button className="jr-btn" onClick={() => setAdding(true)}>
              <Plus size={13} />
              Add voice or screenshot
            </button>
          </div>

          <section aria-label="Description">
            <div className="mb-1.5 flex items-center">
              <h2 className="flex-1 text-sm font-semibold text-[var(--jr-strong)]">Description</h2>
              {!editing && (
                <button
                  className="jr-btn"
                  disabled={processing}
                  aria-label="Edit description"
                  onClick={() => setEditing(true)}
                >
                  <Pencil size={12} />
                  Edit
                </button>
              )}
            </div>
            {editing ? (
              <div className="space-y-2">
                <textarea
                  aria-label="Description"
                  className={cn(control, "h-auto min-h-[16rem] w-full py-2 font-mono leading-5")}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                />
                <div className="flex gap-2">
                  <button
                    className="jr-btn"
                    data-on="true"
                    onClick={() => {
                      patch({ body_md: body });
                      setEditing(false);
                    }}
                  >
                    Save
                  </button>
                  <button
                    className="jr-btn"
                    onClick={() => {
                      setBody(ticket.body_md);
                      setEditing(false);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : ticket.body_md ? (
              <Markdown
                text={ticket.body_md}
                className="text-[0.875rem] text-[var(--jr-text)] prose-headings:text-[var(--jr-strong)]"
              />
            ) : (
              <p className="text-xs text-[var(--jr-muted)]">
                {processing ? "The description appears here once processing finishes." : "Empty."}
              </p>
            )}
          </section>

          <TicketInputs
            projectId={projectId}
            ticketId={ticketId}
            inputs={inputs}
            fallbackCount={ticket.audio_count + ticket.image_count}
            onDetail={setDetail}
            onZoom={setZoom}
          />

          <div className="pt-2">
            <button className="jr-btn text-err" onClick={remove}>
              <Trash2 size={13} />
              Delete ticket
            </button>
          </div>
        </div>
        {zoom && <Lightbox src={zoom} onClose={() => setZoom("")} />}
        {adding && (
          <CaptureDialog
            projectId={projectId}
            ticketId={ticketId}
            onClose={() => setAdding(false)}
            onCreated={() => load()}
          />
        )}
      </aside>
    </div>,
    document.body,
  );
}
