import { useEffect, useState } from "react";
import { ArrowUp, Loader2, Mail, Send, Trash2 } from "lucide-react";
import { api } from "@/api/client";
import type { BoardNote, Session } from "@/types";
import { primaryTicket, shortAgo } from "@/lib/tree";
import { cn } from "@/lib/util";
import { toast } from "@/components/ui/Dialogs";
import Markdown from "@/components/ui/Markdown";
import PlainText from "@/components/ui/PlainText";
import { Block } from "./AnalysisView";
import { useStore } from "@/store/storeContext";

export function NoteView({
  boardNote: boardNote,
  onDelete,
  selfId,
  flat,
}: {
  boardNote: BoardNote;
  onDelete?: () => void;
  selfId?: string;
  flat?: boolean;
}) {
  const { session } = useStore();
  const author = boardNote.author_session_id
    ? (session(boardNote.author_session_id)?.title ?? "Another chat")
    : "You";
  const target = boardNote.target_session_id
    ? (session(boardNote.target_session_id)?.title ?? "A chat")
    : "";
  if (flat) {
    const toMe = !!selfId && boardNote.target_session_id === selfId;
    return (
      <div className="group py-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-2xs text-ink-3">
          <span className="min-w-0 truncate text-ink-2">{author}</span>
          {target && (
            <span className={cn("shrink-0", toMe ? "text-warn" : "truncate")}>
              to {toMe ? "this chat" : target}
            </span>
          )}
          <span className="ml-auto shrink-0 font-mono text-3xs tabular-nums text-ink-4">
            {shortAgo(Date.parse(boardNote.created_at))}
          </span>
          {onDelete && (
            <button
              aria-label="Delete note"
              title="Delete note"
              className="icon-btn -my-1 h-5 w-5 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
              onClick={onDelete}
            >
              <Trash2 size={10} />
            </button>
          )}
        </div>
        <PlainText text={boardNote.body_md} className="mt-0.5 text-xs leading-5 text-ink-2" />
      </div>
    );
  }
  return (
    <div
      className={cn(
        "group rounded-lg border px-2.5 py-2",
        boardNote.target_session_id && boardNote.target_session_id === selfId
          ? "border-accent/25 bg-accent/[0.06]"
          : "border-white/[0.06] bg-white/[0.02]",
      )}
    >
      <div className="mb-1 flex items-center gap-1.5 text-2xs text-ink-3">
        <Mail size={10} className="shrink-0" />
        <span className="truncate text-ink-2">{author}</span>
        {target && (
          <>
            <span>→</span>
            <span className="truncate">
              {boardNote.target_session_id === selfId ? "This chat" : target}
            </span>
          </>
        )}
        {boardNote.ticket_key && (
          <span className="shrink-0 whitespace-nowrap font-mono text-3xs text-ink-4">
            {boardNote.ticket_key}
          </span>
        )}
        <span className="ml-auto shrink-0 font-mono text-3xs">
          {shortAgo(Date.parse(boardNote.created_at))}
        </span>
        {onDelete && (
          <button
            aria-label="Delete note"
            className="icon-btn hidden h-4 w-4 group-hover:flex"
            onClick={onDelete}
          >
            <Trash2 size={10} />
          </button>
        )}
      </div>
      <Markdown
        text={boardNote.body_md}
        className="text-sm prose-p:my-0.5 prose-p:leading-5 text-ink-2"
      />
    </div>
  );
}
export function useBoard(projectId: string, scope: { workstream_id?: string; ticket?: string }) {
  const { boardVersion } = useStore();
  const [notes, setNotes] = useState<BoardNote[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    api
      .board(projectId, scope)
      .then((boardNotes) => {
        if (live)
          setNotes(
            boardNotes.sort(
              (first, second) => Date.parse(second.created_at) - Date.parse(first.created_at),
            ),
          );
      })
      .catch(() => {
        if (live) setNotes([]);
      });
    return () => {
      live = false;
    };
  }, [projectId, scope.workstream_id, scope.ticket, boardVersion, tick]);
  return { notes, reload: () => setTick((count) => count + 1) };
}
export function BoardComposer({
  projectId,
  workstreamId,
  ticket,
  authorSessionId,
  onSent,
  placeholder,
  compact,
}: {
  projectId: string;
  workstreamId?: string;
  ticket?: string;
  authorSessionId?: string;
  onSent: () => void;
  placeholder?: string;
  compact?: boolean;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    try {
      await api.postNote(projectId, {
        body_md: body,
        workstream_id: workstreamId,
        ticket_key: ticket,
        author_session_id: authorSessionId,
      });
      setText("");
      onSent();
      toast("Shared with other tabs", "ok");
    } catch (error: any) {
      toast(`Could not share: ${error?.message ?? error}`, "error");
    } finally {
      setBusy(false);
    }
  };
  if (compact)
    return (
      <div
        className={
          "flex items-end gap-1 rounded-md border border-white/[0.07] bg-white/[0.02] " +
          "pr-1 focus-within:border-white/20"
        }
      >
        <textarea
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            event.target.style.height = "auto";
            event.target.style.height = `${Math.min(event.target.scrollHeight, 120)}px`;
          }}
          rows={1}
          placeholder={placeholder ?? "Note to other chats"}
          aria-label="Note to other chats"
          title="Enter to send · Shift+Enter for a new line"
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229
            ) {
              event.preventDefault();
              send();
            }
          }}
          className={
            "block min-h-8 w-full resize-none bg-transparent px-2.5 py-1.5 text-xs " +
            "leading-5 outline-none placeholder:text-ink-4"
          }
        />
        <button
          className="icon-btn mb-1 disabled:opacity-0"
          aria-label="Send note"
          title="Send to the next turn of other chats"
          disabled={busy || !text.trim()}
          onClick={send}
        >
          {busy ? <Loader2 size={11} className="animate-spin" /> : <ArrowUp size={12} />}
        </button>
      </div>
    );
  return (
    <div
      className={
        "rounded-lg border border-white/[0.08] bg-black/20 " + "focus-within:border-accent/40"
      }
    >
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={2}
        placeholder={placeholder ?? "Note for other chats in this workstream…"}
        aria-label="Board note"
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            send();
          }
        }}
        className={
          "block w-full resize-none bg-transparent px-2.5 py-2 " +
          "text-sm outline-none placeholder:text-ink-4"
        }
      />
      <div className="flex items-center justify-between px-2 pb-1.5">
        <span className="text-3xs text-ink-4">Injected into their next turn</span>
        <button className="btn h-6 px-2 text-2xs" disabled={busy || !text.trim()} onClick={send}>
          {busy ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}Share with
          other tabs
        </button>
      </div>
    </div>
  );
}
export function Board({ session: session }: { session: Session }) {
  const ticket = primaryTicket(session);
  const scope = session.workstream_id
    ? { workstream_id: session.workstream_id }
    : ticket
      ? { ticket }
      : {};
  const { notes, reload } = useBoard(session.project_id, scope);
  const workstreamName = useStore().workstream(session.workstream_id)?.name;
  const mine = (notes ?? [])
    .filter(
      (boardNote) =>
        !boardNote.target_session_id ||
        boardNote.target_session_id === session.id ||
        boardNote.author_session_id === session.id,
    )
    .slice(0, 12);
  return (
    <Block
      key={mine.length ? "notes" : "empty"}
      title="Notes"
      count={mine.length}
      defaultOpen={mine.length > 0}
    >
      <div className="space-y-1.5">
        <BoardComposer
          compact
          placeholder={
            workstreamName ? `Note to chats in ${workstreamName}` : "Note to related chats"
          }
          projectId={session.project_id}
          workstreamId={session.workstream_id || undefined}
          ticket={ticket || undefined}
          authorSessionId={session.id}
          onSent={reload}
        />
        {notes === null ? (
          <div className="skeleton h-8 w-full" />
        ) : !mine.length ? (
          <p className="text-2xs text-ink-4">Notes reach the other chats on their next turn.</p>
        ) : (
          mine.map((boardNoteItem) => (
            <NoteView
              flat
              key={boardNoteItem.id}
              boardNote={boardNoteItem}
              selfId={session.id}
              onDelete={() =>
                api
                  .deleteNote(boardNoteItem.id)
                  .then(reload, (value) => toast(String(value?.message ?? value), "error"))
              }
            />
          ))
        )}
      </div>
    </Block>
  );
}
