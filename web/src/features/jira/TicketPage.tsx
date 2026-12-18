import { IssueKey } from "./index";
import IssueDetail from "./IssueDetail";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  BookOpen,
  ExternalLink,
  Kanban,
  Loader2,
  Mail,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  RefreshCw,
  Sparkles,
  Ticket as TicketIcon,
} from "lucide-react";
import { api } from "@/api/client";
import { isLive, sessionTime } from "@/lib/tree";
import { cn } from "@/lib/util";
import { menuBelow } from "@/components/ui/ContextMenu";
import { toast } from "@/components/ui/Dialogs";
import Markdown from "@/components/ui/Markdown";
import { ago } from "@/lib/format/time";
import { BoardComposer, NoteView, useBoard } from "@/features/chat/ChatBoard";
import { useStore } from "@/store/storeContext";
import { analyze } from "@/lib/actions/sessionActions";
import { openJira, ticketMenu } from "@/lib/actions/ticketActions";
import { Skeleton } from "@/features/workstream/DigestParts";
import { Timeline } from "@/features/workstream/Timeline";
import { ColorDot } from "@/components/ui/indicators";
import { Empty, Section } from "@/components/ui/layout";
import { TicketStatus } from "@/components/ui/status";

export default function TicketPage({
  projectId,
  ticketKey,
}: {
  projectId: string;
  ticketKey: string;
}) {
  const store = useStore();
  const projectItem = store.project(projectId);
  const knowledgeItem = store.knowledge[projectId];
  const [showArchived, setShowArchived] = useState(false);
  const [digesting, setDigesting] = useState(false);
  useEffect(() => {
    store.loadKnowledge(projectId);
  }, [projectId]);
  const ticketItem = knowledgeItem?.tickets.find((ticket) => ticket.key === ticketKey);
  const all = useMemo(
    () =>
      store.state.sessions.filter(
        (session) =>
          session.project_id === projectId && (session.ticket_keys ?? []).includes(ticketKey),
      ),
    [store.state.sessions, projectId, ticketKey],
  );
  const chats = showArchived ? all : all.filter((session) => !session.archived);
  const active = all.filter((session) => !session.archived);
  const live = active.filter(isLive).length;
  const wsId =
    ticketItem?.workstream_id ||
    [...all]
      .sort((first, second) => sessionTime(second) - sessionTime(first))
      .find((session) => session.workstream_id)?.workstream_id;
  const workstreamItem = store.workstream(wsId);
  const { notes, reload } = useBoard(projectId, { ticket: ticketKey });
  const node = store.state.nodes.find((node) => node.id === projectItem?.node_id);
  const jira = !!node?.online && !!node.features?.includes("jira");

  if (!projectItem)
    return store.loaded ? (
      <Empty icon={TicketIcon} title="Project not found" className="h-full" />
    ) : (
      <Skeleton />
    );
  const regenerate = async () => {
    setDigesting(true);
    try {
      await api.digest(projectId, { ticket: ticketKey });
      toast("Regenerating digest…", "ok");
      window.setTimeout(() => store.loadKnowledge(projectId), 4000);
    } catch (error: any) {
      toast(`Digest failed: ${error?.message ?? error}`, "error");
    } finally {
      setDigesting(false);
    }
  };

  if (jira && node)
    return (
      <div className="h-full overflow-y-auto bg-[#1f1f21]">
        <div className="mx-auto max-w-[100rem]">
          <IssueDetail
            key={ticketKey}
            projectId={projectId}
            nodeId={node.id}
            issueKey={ticketKey}
          />
          <div className="p-6">
            <Section title="Board" icon={Mail}>
              <BoardComposer
                projectId={projectId}
                workstreamId={wsId}
                ticket={ticketKey}
                onSent={reload}
                placeholder={`Note for every chat on ${ticketKey}…`}
              />
              {notes?.slice(0, 20).map((note) => (
                <NoteView
                  key={note.id}
                  boardNote={note}
                  onDelete={() => api.deleteNote(note.id).then(reload)}
                />
              ))}
            </Section>
            <div className="mt-3 flex gap-2">
              <button
                className="btn"
                disabled={!active.length}
                onClick={() =>
                  analyze(
                    store,
                    active.map((session) => session.id),
                  )
                }
              >
                Analyze all
              </button>
              <button className="btn" disabled={digesting} onClick={regenerate}>
                Regenerate digest
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[68.75rem] space-y-5 px-6 py-7 animate-fade-in">
        <header className="flex flex-wrap items-start gap-4">
          <span
            className={
              "mt-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl " +
              "border border-accent/25 bg-accent/10 text-accent-hover"
            }
          >
            <TicketIcon size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs text-ink-3">
              <Link
                to={`/p/${projectItem.id}`}
                className="flex items-center gap-1.5 hover:text-ink-2"
              >
                <ColorDot color={projectItem.color} />
                {projectItem.name}
              </Link>
              {workstreamItem && (
                <>
                  <span>/</span>
                  <Link
                    to={`/w/${workstreamItem.id}`}
                    className="flex items-center gap-1.5 hover:text-ink-2"
                  >
                    <ColorDot color={workstreamItem.color} square />
                    {workstreamItem.name}
                  </Link>
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-mono text-2xl font-light tracking-tight text-ink">
                <IssueKey issueKey={ticketKey} projectId={projectId} />
              </h1>
              <TicketStatus status={ticketItem?.status} />
            </div>
            {ticketItem?.summary ? (
              <p className="mt-0.5 max-w-2xl text-sm text-ink-2">{ticketItem.summary}</p>
            ) : (
              !knowledgeItem && <div className="skeleton mt-1 h-4 w-72" />
            )}
            <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-ink-3">
              <span>
                {active.length} chat{active.length === 1 ? "" : "s"}
              </span>
              {live > 0 && (
                <span className="flex items-center gap-1 text-ok/90">
                  <span className="h-1.5 w-1.5 rounded-full bg-ok" />
                  {live} live
                </span>
              )}
              {ticketItem?.updated_at && <span>Updated {ago(ticketItem.updated_at)}</span>}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button
              className="btn btn-primary"
              onClick={() =>
                store.openNewChat({
                  projectId,
                  workstream_id: wsId,
                  ticket_keys: [ticketKey],
                })
              }
            >
              <MessageSquarePlus size={13} />
              Start chat
            </button>
            <button className="btn" onClick={() => openJira(store, projectId, ticketKey)}>
              <ExternalLink size={13} />
              Open in Jira
            </button>
            <button
              className="btn"
              disabled={!active.length}
              onClick={() =>
                analyze(
                  store,
                  active.map((session) => session.id),
                )
              }
            >
              <Sparkles size={13} />
              Analyze all
            </button>
            <button className="btn" disabled={digesting} onClick={regenerate}>
              {digesting ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Regenerate digest
            </button>
            <button
              aria-label="Ticket actions"
              className="icon-btn h-7 w-7"
              onClick={(event) =>
                menuBelow(event.currentTarget, ticketMenu(store, projectId, ticketKey, wsId))
              }
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
        </header>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_23.75rem]">
          <div className="min-w-0 space-y-5">
            <Section
              title="Digest"
              icon={BookOpen}
              actions={
                ticketItem?.digest_updated_at ? (
                  <span className="text-2xs text-ink-3">
                    Updated {ago(ticketItem.digest_updated_at)}
                  </span>
                ) : null
              }
            >
              {!knowledgeItem ? (
                <div className="space-y-2">
                  <div className="skeleton h-4 w-3/4" />
                  <div className="skeleton h-4 w-2/3" />
                </div>
              ) : ticketItem?.digest_md ? (
                <Markdown text={ticketItem.digest_md} />
              ) : (
                <Empty icon={BookOpen} title="No digest yet" className="py-6">
                  A ticket digest collects what was done, decisions and open questions across its
                  chats. It appears after they are analyzed.
                </Empty>
              )}
            </Section>
            <Section
              title="Chats"
              icon={MessageSquare}
              actions={
                <button
                  className={cn("btn btn-ghost h-6 px-2 text-2xs", showArchived && "text-ink")}
                  aria-pressed={showArchived}
                  onClick={() => setShowArchived(!showArchived)}
                >
                  <Archive size={11} />
                  {showArchived ? "Hide archived" : "Show archived"}
                </button>
              }
            >
              <Timeline ctx={store} sessions={chats} showTicket={false} />
            </Section>
          </div>
          <div className="min-w-0 space-y-5">
            <Section title="Jira" icon={Kanban}>
              {jira && node ? (
                <IssueDetail projectId={projectId} nodeId={node.id} issueKey={ticketKey} />
              ) : (
                <div className="text-xs leading-relaxed text-ink-3">
                  {node?.features?.includes("jira")
                    ? `${node.hostname} is offline — Jira details load through the laptop.`
                    : "This project's node has no Jira configured. " +
                      "Open in Jira uses the project's Jira link."}
                </div>
              )}
            </Section>
            <Section title="Board" icon={Mail}>
              <div className="space-y-2">
                <BoardComposer
                  projectId={projectId}
                  workstreamId={wsId}
                  ticket={ticketKey}
                  onSent={reload}
                  placeholder={`Note for every chat on ${ticketKey}…`}
                />
                {notes === null ? (
                  <div className="skeleton h-12 w-full" />
                ) : !notes.length ? (
                  <div className="py-2 text-center text-xs text-ink-3">
                    No notes for this ticket yet.
                  </div>
                ) : (
                  notes
                    .slice(0, 20)
                    .map((note) => (
                      <NoteView
                        key={note.id}
                        boardNote={note}
                        onDelete={() =>
                          api
                            .deleteNote(note.id)
                            .then(reload, (value) =>
                              toast(String(value?.message ?? value), "error"),
                            )
                        }
                      />
                    ))
                )}
              </div>
            </Section>
          </div>
        </div>
      </div>
    </div>
  );
}
