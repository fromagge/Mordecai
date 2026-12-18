import MemoryPage from "@/features/memory/MemoryPage";
import { IssueKey } from "@/features/jira/index";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  BookOpen,
  Mail,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Sparkles,
  Ticket as TicketIcon,
} from "lucide-react";
import { api } from "@/api/client";
import type { Ticket } from "@/types";
import { isLive, primaryTicket, sessionTime, shortAgo } from "@/lib/tree";
import { cn } from "@/lib/util";
import { menuBelow } from "@/components/ui/ContextMenu";
import { toast } from "@/components/ui/Dialogs";
import { ago } from "@/lib/format/time";
import { BoardComposer, NoteView, useBoard } from "@/features/chat/ChatBoard";
import { useStore } from "@/store/storeContext";
import { analyze } from "@/lib/actions/sessionActions";
import { workstreamCwd, workstreamMenu } from "@/lib/actions/workstreamActions";
import { Skeleton, RegenerateButton, DigestBody } from "./DigestParts";
import { Timeline } from "./Timeline";
import { Disclosure, Empty, Section, Segmented } from "@/components/ui/layout";
import { ProjectAvatar, WorkstreamAvatar } from "@/components/ui/avatars";
import { TicketStatus } from "@/components/ui/status";

export default function WorkstreamPage({ workstreamId }: { workstreamId: string }) {
  const store = useStore();
  const base = store.workstream(workstreamId);
  const pid = base?.project_id ?? "";
  const knowledgeItem = pid ? store.knowledge[pid] : undefined;
  const [view, setView] = useState<"overview" | "memory">("overview");
  const [showArchived, setShowArchived] = useState(false);
  const [digesting, setDigesting] = useState(false);
  useEffect(() => {
    if (pid) store.loadKnowledge(pid);
  }, [pid]);
  const kw = knowledgeItem?.workstreams.find((workstream) => workstream.id === workstreamId);
  const workstreamItem = base ? { ...base, ...kw } : kw;
  const all = useMemo(
    () => store.state.sessions.filter((session) => session.workstream_id === workstreamId),
    [store.state.sessions, workstreamId],
  );
  const chats = showArchived ? all : all.filter((session) => !session.archived);
  const live = all.filter((session) => !session.archived && isLive(session)).length;
  const tickets = useMemo(() => {
    const keys = new Set(all.map(primaryTicket).filter(Boolean));
    const known = (knowledgeItem?.tickets ?? []).filter(
      (ticket) => ticket.workstream_id === workstreamId || keys.has(ticket.key),
    );
    const rows: Ticket[] = [
      ...known,
      ...[...keys]
        .filter((key) => !known.some((ticket) => ticket.key === key))
        .map((key) => ({
          project_id: pid,
          key,
          summary: "",
          status: "",
          workstream_id: workstreamId,
        })),
    ];
    return rows
      .map((row) => {
        const ss = all.filter((session) => (session.ticket_keys ?? []).includes(row.key));
        return { t: row, n: ss.length, at: Math.max(0, ...ss.map(sessionTime)) };
      })
      .sort((first, second) => second.at - first.at || first.t.key.localeCompare(second.t.key));
  }, [knowledgeItem, all, workstreamId, pid]);
  const { notes, reload } = useBoard(pid, { workstream_id: workstreamId });

  if (!workstreamItem)
    return store.loaded ? (
      <Empty icon={BookOpen} title="Workstream not found" className="h-full">
        It may have been deleted; its chats moved to Unsorted.
      </Empty>
    ) : (
      <Skeleton />
    );
  const projectItem = store.project(workstreamItem.project_id);
  const regenerate = async () => {
    setDigesting(true);
    try {
      await api.digest(workstreamItem.project_id, { workstream_id: workstreamItem.id });
      toast("Regenerating digest…", "ok");
      window.setTimeout(() => store.loadKnowledge(workstreamItem.project_id), 4000);
    } catch (error: any) {
      toast(`Digest failed: ${error?.message ?? error}`, "error");
    } finally {
      setDigesting(false);
    }
  };
  const active = all.filter((session) => !session.archived);

  return (
    <div className="h-full overflow-y-auto">
      <div className="page animate-fade-in">
        <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <WorkstreamAvatar pick={workstreamItem} size="lg" className="mt-1" />
          <div className="min-w-0 flex-1">
            {projectItem && (
              <Link
                to={`/p/${projectItem.id}`}
                className="inline-flex max-w-full items-center gap-1.5 text-btn text-xs"
              >
                <ProjectAvatar pick={projectItem} size="xs" />
                <span className="truncate">{projectItem.name}</span>
              </Link>
            )}
            <h1 className="page-title truncate">{workstreamItem.name}</h1>
            {workstreamItem.description && (
              <p className="mt-0.5 max-w-2xl text-sm text-ink-2">{workstreamItem.description}</p>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
              <span>
                {active.length} chat{active.length === 1 ? "" : "s"}
              </span>
              {live > 0 && (
                <>
                  <span className="text-ink-4">·</span>
                  <span className="flex items-center gap-1 text-ok/90">
                    <span className="h-1.5 w-1.5 rounded-full bg-ok" />
                    {live} live
                  </span>
                </>
              )}
              <span className="text-ink-4">·</span>
              <span>
                {tickets.length} ticket{tickets.length === 1 ? "" : "s"}
              </span>
              {!!workstreamItem.match_paths?.length && (
                <span
                  title={workstreamItem.match_paths.join(", ")}
                  className={
                    "min-w-0 max-w-[16rem] truncate font-mono text-2xs " +
                    "text-ink-4 max-md:hidden"
                  }
                >
                  · {workstreamItem.match_paths.join(", ")}
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              className="btn btn-primary"
              onClick={() =>
                store.openNewChat({
                  projectId: workstreamItem.project_id,
                  workstream_id: workstreamItem.id,
                  cwd: workstreamCwd(projectItem, workstreamItem),
                })
              }
            >
              <MessageSquarePlus size={13} />
              New chat
            </button>
            <button
              aria-label="Workstream actions"
              className="icon-btn h-7 w-7"
              onClick={(event) =>
                menuBelow(
                  event.currentTarget,
                  workstreamMenu(store, workstreamItem.project_id, workstreamItem),
                )
              }
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
        </header>

        <Segmented
          label="Workstream view"
          value={view}
          onChange={setView}
          options={[
            { value: "overview", label: "Overview" },
            { value: "memory", label: "Memory" },
          ]}
        />

        {view === "memory" ? (
          <MemoryPage
            projectId={workstreamItem.project_id}
            workstreamId={workstreamItem.id}
            embedded
          />
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="min-w-0 space-y-5">
              <Section
                title="Digest"
                icon={BookOpen}
                actions={
                  <>
                    {workstreamItem.digest_updated_at && (
                      <span className="text-2xs text-ink-3">
                        Updated {ago(workstreamItem.digest_updated_at)}
                      </span>
                    )}
                    <RegenerateButton busy={digesting} onClick={regenerate} />
                  </>
                }
              >
                <DigestBody
                  loaded={!!knowledgeItem}
                  md={workstreamItem.digest_md}
                  empty={
                    "No digest yet. Digests summarize what this workstream " +
                    "is, its current state, decisions and gotchas — they " +
                    "appear after its chats are analyzed, or regenerate one " +
                    "now."
                  }
                />
              </Section>
              <Section
                title="Chats"
                icon={MessageSquare}
                bodyClass="p-2"
                actions={
                  <>
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={!active.length}
                      title="Analyze every chat in this workstream"
                      onClick={() =>
                        analyze(
                          store,
                          active.map((session) => session.id),
                        )
                      }
                    >
                      <Sparkles size={11} />
                      Analyze
                    </button>
                    <button
                      className={cn("btn btn-ghost btn-sm", showArchived && "text-ink")}
                      aria-pressed={showArchived}
                      onClick={() => setShowArchived(!showArchived)}
                    >
                      <Archive size={11} />
                      {showArchived ? "Hide archived" : "Archived"}
                    </button>
                  </>
                }
              >
                <Timeline ctx={store} sessions={chats} />
              </Section>
            </div>
            <div className="min-w-0 space-y-5">
              <Section title="Tickets" icon={TicketIcon} bodyClass="p-1.5">
                {!tickets.length ? (
                  <div className="px-2 py-3 text-center text-xs text-ink-3">
                    No tickets linked yet. Jira keys in prompts and analyses show up here.
                  </div>
                ) : (
                  <ul className="space-y-px">
                    {tickets.map(({ t: ticket, n: count, at }) => (
                      <li key={ticket.key}>
                        <Link
                          to={`/k/${encodeURIComponent(`${workstreamItem.project_id}:${ticket.key}`)}`}
                          className={
                            "block rounded-md px-2 py-1.5 transition-colors " +
                            "hover:bg-white/[0.04]"
                          }
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="text-ink-2">
                              <IssueKey
                                issueKey={ticket.key}
                                projectId={workstreamItem.project_id}
                              />
                            </span>
                            <span className="flex-1" />
                            <TicketStatus status={ticket.status} />
                          </div>
                          {ticket.summary && (
                            <div className="mt-0.5 truncate text-sm text-ink-2">
                              {ticket.summary}
                            </div>
                          )}
                          <div className="mt-0.5 font-mono text-3xs text-ink-4">
                            {count} chat{count === 1 ? "" : "s"}
                            {at ? ` · ${shortAgo(at)}` : ""}
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Disclosure
                title="Board"
                icon={Mail}
                persist="ws.board"
                summary={
                  notes === null
                    ? undefined
                    : notes.length
                      ? `${notes.length} note${notes.length === 1 ? "" : "s"}`
                      : "No notes"
                }
              >
                <div className="space-y-2">
                  <BoardComposer
                    projectId={workstreamItem.project_id}
                    workstreamId={workstreamItem.id}
                    onSent={reload}
                    placeholder={`Note for every chat in ${workstreamItem.name}…`}
                  />
                  {notes === null ? (
                    <div className="skeleton h-12 w-full" />
                  ) : !notes.length ? (
                    <div className="py-2 text-center text-xs text-ink-3">
                      Notes are injected into the next turn of chats in this workstream.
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
              </Disclosure>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
