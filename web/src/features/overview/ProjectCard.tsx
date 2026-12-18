import { rememberIssueTypes } from "@/features/jira/cache";
import { IssueKey } from "@/features/jira/index";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ChevronRight,
  Layers,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Plus,
  SquareTerminal,
} from "lucide-react";
import { Link } from "react-router-dom";
import type { JiraIssueSummary, Project } from "@/types";
import { menuAt, menuBelow } from "@/components/ui/ContextMenu";
import { JiraIcon } from "@/components/ui/BrandIcons";
import { isLive, sessionTime, shortAgo } from "@/lib/tree";
import { cn, load, save } from "@/lib/util";
import { chatContextFromIssue } from "./overviewUtil";
import { useStore } from "@/store/storeContext";
import { projectMenu } from "@/lib/actions/projectActions";
import { sessionMenu } from "@/lib/actions/sessionActions";
import { workstreamMenu } from "@/lib/actions/workstreamActions";
import { useJira, lastAt, JIRA_MAX, LinkIcon } from "./NeedsYou";
import { Count, StatusDot, TicketStatus } from "@/components/ui/status";
import { OnlineDot } from "@/components/ui/indicators";
import { ProjectAvatar, WorkstreamAvatar } from "@/components/ui/avatars";

type CardTab = "chats" | "workstreams" | "jira";
function CardTabs({
  value,
  options,
  onChange,
  label,
}: {
  value: CardTab;
  options: { value: CardTab; label: string; icon: ReactNode; n?: string }[];
  onChange: (kind: CardTab) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex min-w-0 gap-0.5 overflow-x-auto scrollbar-none"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "inline-flex h-6 shrink-0 items-center gap-1.5 " +
              "rounded-md px-2 text-xs transition-colors max-md:h-9 " +
              "max-md:px-3",
            value === option.value
              ? "bg-white/[0.07] text-ink"
              : "text-ink-3 hover:bg-white/[0.04] hover:text-ink-2",
          )}
        >
          {option.icon}
          {option.label}
          {option.n && <span className="font-mono text-3xs text-ink-3">{option.n}</span>}
        </button>
      ))}
    </div>
  );
}
export function ProjectCard({ project: project, now }: { project: Project; now: number }) {
  const store = useStore();
  const { state, permCount, unread, meta, openNewChat, newTerminal, openTab } = store;
  const node = state.nodes.find((node) => node.id === project.node_id);
  const jira = useJira(node);
  useEffect(() => {
    if (jira && "issues" in jira) rememberIssueTypes(project.id, jira.issues);
  }, [project.id, jira]);
  const [tab, setTabState] = useState<CardTab>(() =>
    load<CardTab>(`sw.ov.tab.${project.id}`, "chats"),
  );
  const setTab = (kind: CardTab) => {
    setTabState(kind);
    save(`sw.ov.tab.${project.id}`, kind);
  };
  const shown: CardTab = tab === "jira" && jira === null ? "chats" : tab;
  const recent = useMemo(
    () =>
      state.sessions
        .map((session, i) => ({ s: session, i, at: lastAt(session, meta[session.id]) ?? 0 }))
        .filter((data) => data.s.project_id === project.id && !data.s.archived)
        .sort((first, second) => second.at - first.at || second.i - first.i)
        .slice(0, 5),
    [state.sessions, meta, project.id],
  );
  const wsRows = useMemo(() => {
    const sessions = state.sessions.filter(
      (session) => session.project_id === project.id && !session.archived,
    );
    return state.workstreams
      .filter((workstream) => workstream.project_id === project.id)
      .map((workstream) => {
        const mine = sessions.filter((session) => session.workstream_id === workstream.id);
        return {
          w: workstream,
          n: mine.length,
          live: mine.filter(isLive).length,
          at: Math.max(0, ...mine.map(sessionTime)),
        };
      })
      .filter((data) => data.n)
      .sort((first, second) => second.live - first.live || second.at - first.at)
      .slice(0, 5);
  }, [state.sessions, state.workstreams, project.id]);
  const pending = state.sessions
    .filter((session) => session.project_id === project.id)
    .reduce((total, session) => total + permCount(session), 0);
  const live = state.sessions.filter(
    (session) => session.project_id === project.id && !session.archived && isLive(session),
  ).length;
  const tickets = store.knowledge[project.id]?.tickets;
  const startChat = (i: JiraIssueSummary) =>
    openNewChat({
      projectId: project.id,
      ticket_keys: [i.key],
      workstream_id: tickets?.find((ticket) => ticket.key === i.key)?.workstream_id || undefined,
      context: chatContextFromIssue(i),
    });
  const jiraCount =
    jira && "issues" in jira
      ? jira.issues.length >= JIRA_MAX
        ? `${JIRA_MAX}+`
        : String(jira.issues.length)
      : undefined;
  return (
    <article
      aria-label={project.name}
      className="card flex min-w-0 flex-col overflow-hidden"
      onContextMenu={(event) => menuAt(event, projectMenu(store, project))}
    >
      <header className="flex items-center gap-3 px-4 pb-3 pt-3.5">
        <ProjectAvatar pick={project} size="lg" />
        <div className="min-w-0 flex-1">
          <Link
            to={`/p/${project.id}`}
            onClick={() => openTab({ kind: "project", id: project.id })}
            className="block truncate text-md font-medium text-ink hover:underline"
          >
            {project.name}
          </Link>
          <div className="flex min-w-0 items-center gap-1.5 text-2xs text-ink-3">
            <OnlineDot online={node?.online} />
            <span className="truncate">{node ? node.hostname : "No node"}</span>
            {live > 0 && <span className="shrink-0">· {live} live</span>}
          </div>
        </div>
        <Count count={pending} tone="amber" title="Pending approvals" />
        <button
          aria-label={`${project.name} actions`}
          className="icon-btn"
          onClick={(event) => menuBelow(event.currentTarget, projectMenu(store, project))}
        >
          <MoreHorizontal size={14} />
        </button>
      </header>
      <div className="flex items-center gap-1 px-4 pb-3">
        <button className="btn" onClick={() => openNewChat({ projectId: project.id })}>
          <Plus size={13} />
          New chat
        </button>
        <button
          className="icon-btn h-7 w-7"
          aria-label="New terminal"
          title="New terminal"
          onClick={() => newTerminal(project.id)}
        >
          <SquareTerminal size={14} />
        </button>
        {project.links.length > 0 && <span className="mx-1 h-4 w-px bg-white/[0.08]" />}
        {project.links.map((link) => (
          <a
            key={link.url}
            className="icon-btn h-7 w-7"
            href={link.url}
            target="_blank"
            rel="noreferrer"
            aria-label={link.label}
            title={link.label}
          >
            <LinkIcon url={link.url} label={link.label} />
          </a>
        ))}
      </div>
      <div className="border-t border-white/[0.05] px-2 pb-2 pt-2">
        <div className="mb-1 px-1">
          <CardTabs
            label={`${project.name} lists`}
            value={shown}
            onChange={setTab}
            options={[
              { value: "chats", label: "Recent", icon: <MessageSquare size={12} /> },
              ...(wsRows.length
                ? [
                    {
                      value: "workstreams" as const,
                      label: "Workstreams",
                      icon: <Layers size={12} />,
                    },
                  ]
                : []),
              ...(jira !== null
                ? [
                    {
                      value: "jira" as const,
                      label: "Jira",
                      icon: <JiraIcon size={12} />,
                      n: jiraCount,
                    },
                  ]
                : []),
            ]}
          />
        </div>
        {shown === "chats" &&
          (recent.length ? (
            <ul>
              {recent.map(({ s: session, at }) => (
                <li key={session.id}>
                  <Link
                    to={`/s/${session.id}`}
                    onContextMenu={(event) => menuAt(event, sessionMenu(store, session))}
                    className="list-row"
                  >
                    <StatusDot status={session.status} background={session.background_tasks} />
                    <span className="min-w-0 flex-1 truncate">{session.title}</span>
                    {unread[`session:${session.id}`] && (
                      <span title="Unread" className="h-1.5 w-1.5 shrink-0 rounded-full bg-info" />
                    )}
                    {at > 0 && (
                      <span
                        title={new Date(at).toLocaleString()}
                        className="shrink-0 font-mono text-2xs text-ink-4"
                      >
                        {shortAgo(at, now)}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-2 py-1.5 text-sm text-ink-3">No chats yet.</div>
          ))}
        {shown === "workstreams" && (
          <ul>
            {wsRows.map(({ w: workstream, n: count, live, at }) => (
              <li key={workstream.id}>
                <Link
                  to={`/w/${workstream.id}`}
                  onContextMenu={(event) =>
                    menuAt(event, workstreamMenu(store, project.id, workstream))
                  }
                  className="list-row"
                >
                  <WorkstreamAvatar pick={workstream} />
                  <span className="min-w-0 flex-1 truncate">{workstream.name}</span>
                  {live > 0 ? (
                    <span className="flex shrink-0 items-center gap-1 text-2xs text-ok/90">
                      <span className="h-1.5 w-1.5 rounded-full bg-ok" />
                      {live} live
                    </span>
                  ) : (
                    <span className="shrink-0 text-2xs text-ink-4">
                      {count} chat{count === 1 ? "" : "s"}
                    </span>
                  )}
                  <span className="w-8 shrink-0 text-right font-mono text-2xs text-ink-4">
                    {shortAgo(at, now)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {shown === "jira" && (
          <>
            {!jira && <div className="px-2 py-1.5 text-sm text-ink-3">Loading…</div>}
            {jira && "error" in jira && (
              <div className="px-2 py-1.5 text-sm text-err">{jira.error}</div>
            )}
            {jira &&
              "issues" in jira &&
              (jira.issues.length === 0 ? (
                <div className="px-2 py-1.5 text-sm text-ink-3">No issues.</div>
              ) : (
                <ul>
                  {jira.issues.slice(0, 5).map((i) => (
                    <li key={i.key} className="group list-row">
                      <Link
                        to={`/k/${encodeURIComponent(`${project.id}:${i.key}`)}`}
                        className="flex min-w-0 flex-1 items-center gap-2"
                        title={i.summary}
                      >
                        <span className="shrink-0 text-ink-2">
                          <IssueKey issueKey={i.key} type={i.type} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{i.summary}</span>
                      </Link>
                      <TicketStatus status={i.status} className="max-sm:hidden" />
                      <button
                        className={
                          "icon-btn hover-reveal opacity-0 " +
                          "focus-visible:opacity-100 group-hover:opacity-100"
                        }
                        aria-label={`Start chat on ${i.key}`}
                        title={`Start chat on ${i.key}`}
                        onClick={() => startChat(i)}
                      >
                        <MessageSquarePlus size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              ))}
            <Link
              to={`/j/${project.id}`}
              onClick={() => openTab({ kind: "jira", id: project.id })}
              className="list-row text-xs text-ink-3"
            >
              <JiraIcon size={12} />
              Open Jira
              <ChevronRight size={12} className="ml-auto" />
            </Link>
          </>
        )}
      </div>
    </article>
  );
}
