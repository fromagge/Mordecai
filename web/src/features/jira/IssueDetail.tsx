import Activity from "./Activity";
import { rememberIssueTypes } from "./cache";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ChevronDown,
  Copy,
  FileCode,
  FileImage,
  FileText,
  Link2,
  MessageSquarePlus,
  MoreHorizontal,
  Paperclip,
  Send,
} from "lucide-react";
import { api } from "@/api/client";
import type { JiraIssue, JiraTransition, SessionAnalysis } from "@/types";
import { cn } from "@/lib/util";
import { hardBreaks } from "@/features/github/mdText";
import { useIsMobile } from "@/lib/media";
import { toast } from "@/components/ui/Dialogs";
import Markdown from "@/components/ui/Markdown";
import { menuBelow, type MenuItem } from "@/components/ui/ContextMenu";
import { DigestSummary } from "@/features/overview/DigestSummary";
import { JiraIcon } from "@/components/ui/BrandIcons";
import { Avatar, IssueKey, issueChatPrompt, PriorityIcon, statusCategory } from "./index";
import { ago } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";
import { OutcomePill } from "@/components/ui/status";
import { ProgressBar } from "@/components/ui/indicators";
import { ProjectAvatar, WorkstreamAvatar } from "@/components/ui/avatars";

const ACTIVITY_TABS = ["All", "Comments", "History", "Work log", "Mordecai chats", "Knowledge"];

export default function IssueDetail({
  projectId,
  nodeId,
  issueKey,
  onChanged,
  menu,
}: {
  projectId: string;
  nodeId: string;
  issueKey: string;
  onChanged?: () => void;
  menu?: MenuItem[];
}) {
  const store = useStore(),
    project = store.project(projectId),
    node = store.state.nodes.find((node) => node.id === nodeId);
  const mobile = useIsMobile();
  const [issue, setIssue] = useState<JiraIssue | null>(null),
    [transitions, setTransitions] = useState<JiraTransition[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [comment, setComment] = useState(""),
    [activity, setActivity] = useState("Comments");
  useEffect(() => {
    if (issue)
      rememberIssueTypes(projectId, [
        issue,
        ...(issue.subtasks || []),
        ...(issue.parent ? [issue.parent] : []),
      ]);
  }, [projectId, issue]);
  const ticket = store.knowledge[projectId]?.tickets.find((ticket) => ticket.key === issueKey);
  const chats = store.state.sessions.filter(
    (session) => session.project_id === projectId && session.ticket_keys?.includes(issueKey),
  );
  const ws = store.workstream(
    ticket?.workstream_id || chats.find((chat) => chat.workstream_id)?.workstream_id,
  );
  const currentVisible = store.state.sessions.find(
    (session) =>
      session.project_id === projectId &&
      store.layout.groups.some((group) => group.active === `session:${session.id}`),
  );
  const current =
    currentVisible ||
    [...store.tabs]
      .reverse()
      .filter((tabRef) => tabRef.kind === "session")
      .map((tabRef) =>
        store.state.sessions.find(
          (session) => session.id === tabRef.id && session.project_id === projectId,
        ),
      )
      .find(Boolean);
  const latestAnalyzed = [...chats]
    .filter((session) => session.analysis_status === "done")
    .sort((first, second) => (second.updated_at || "").localeCompare(first.updated_at || ""))[0];
  const [analysis, setAnalysis] = useState<SessionAnalysis | null>(null);
  useEffect(() => {
    let live = true;
    setAnalysis(null);
    if (latestAnalyzed)
      api.analysis(latestAnalyzed.id).then(
        (sessionAnalysis) => {
          if (live) setAnalysis(sessionAnalysis);
        },
        () => {},
      );
    return () => {
      live = false;
    };
  }, [latestAnalyzed?.id]);
  const load = useCallback(async () => {
    const [i, data] = await Promise.all([
      api.rpc<JiraIssue>(nodeId, "jira.issue", { key: issueKey }),
      api.rpc<{ transitions: JiraTransition[] }>(nodeId, "jira.transitions", {
        key: issueKey,
      }),
    ]);
    setIssue(i);
    setTransitions(data?.transitions || []);
  }, [nodeId, issueKey]);
  useEffect(() => {
    store.loadKnowledge(projectId);
  }, [projectId]);
  useEffect(() => {
    let live = true;
    setIssue(null);
    setError("");
    setComment("");
    setActivity("Comments");
    if (node?.online && node.features?.includes("jira")) {
      Promise.all([
        api.rpc<JiraIssue>(nodeId, "jira.issue", { key: issueKey }),
        api.rpc<{ transitions: JiraTransition[] }>(nodeId, "jira.transitions", {
          key: issueKey,
        }),
      ])
        .then(([i, data]) => {
          if (live) {
            setIssue(i);
            setTransitions(data?.transitions || []);
          }
        })
        .catch((value) => {
          if (live) setError(value.message);
        });
    }
    return () => {
      live = false;
    };
  }, [nodeId, issueKey, node?.online, node?.features?.join()]);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
      onChanged?.();
    } catch (error: any) {
      setError(error.message || "Jira request failed");
    } finally {
      setBusy(false);
    }
  };
  const send = () =>
    run(async () => {
      await api.rpc(nodeId, "jira.comment", {
        key: issueKey,
        body: comment.trim(),
      });
      setComment("");
    });
  const link = async () => {
    if (!current) return;
    try {
      const updated = await api.updateSession(current.id, {
        ticket_keys: [...new Set([...(current.ticket_keys || []), issueKey])],
      });
      store.patchSession(current.id, updated);
      toast(`Linked to ${current.title}`, "ok");
    } catch (error: any) {
      toast(error.message, "error");
    }
  };
  if (!node?.online || !node.features?.includes("jira"))
    return (
      <div className="card m-6 space-y-3 p-5 max-md:m-3 max-md:p-4">
        <span className="text-zinc-300">
          <IssueKey issueKey={issueKey} />
        </span>
        <p className="text-sm text-zinc-400">
          {!node?.online
            ? "Node offline. Reconnect the laptop to load Jira details."
            : "Jira is not configured on this project's node."}
        </p>
        {ticket?.digest_md && <DigestSummary md={ticket.digest_md} />}
      </div>
    );
  if (!issue && !error)
    return (
      <div aria-label="Loading issue" className="space-y-5 p-6 animate-pulse max-md:p-3">
        <div className="skeleton h-5 w-48" />
        <div className="skeleton h-9 w-4/5" />
        <div className="skeleton h-64 w-full" />
      </div>
    );
  const issueRow = (i: {
    key: string;
    summary: string;
    type?: string;
    status: string;
    status_category?: string;
    priority?: string;
    assignee?: string;
  }) => (
    <Link
      key={i.key}
      to={`/k/${encodeURIComponent(`${projectId}:${i.key}`)}`}
      className={
        "flex h-10 min-w-0 items-center gap-2 border-b " +
        "border-[rgba(227,228,242,0.12)] px-2 text-[0.875rem] " +
        "leading-5 transition-colors last:border-b-0 " +
        "hover:bg-[var(--jr-hover)]"
      }
    >
      <span className="shrink-0 text-[var(--jr-muted)] [&_.font-mono]:text-[0.875rem]">
        <IssueKey issueKey={i.key} type={i.type} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[var(--jr-text)]">{i.summary}</span>
      <span
        className="jr-lozenge gap-0.5 max-sm:hidden"
        data-cat={statusCategory(i.status_category, i.status)}
      >
        {i.status}
        <ChevronDown size={12} />
      </span>
      <PriorityIcon priority={i.priority} />
      <span className="jr-av inline-flex">
        <Avatar name={i.assignee} size={24} />
      </span>
    </Link>
  );
  const startChat = () =>
    issue &&
    store.openNewChat({
      projectId,
      workstream_id: ws?.id,
      ticket_keys: [issueKey],
      context: { label: issue.key, text: issueChatPrompt(issue), icon: "jira" },
    });
  const moreItems: MenuItem[] = [
    {
      label: current ? `Link to “${current.title}”` : "Link to current chat",
      icon: Link2,
      disabled: !current,
      onSelect: link,
    },
    {
      label: "Copy key",
      icon: Copy,
      onSelect: () =>
        navigator.clipboard.writeText(issueKey).then(
          () => toast("Key copied", "ok"),
          () => toast("Could not copy key", "error"),
        ),
    },
    ...(menu?.length ? [{ type: "separator" } as const, ...menu] : []),
  ];
  const sectionTitle = "mb-2 text-[0.875rem] font-medium leading-5 text-[var(--jr-text)]";
  const groupTitle = "mb-2 text-base font-semibold leading-5 text-[var(--jr-text)]";
  const cat = statusCategory(issue?.status_category, issue?.status);
  return (
    <div className="jira jira-detail space-y-4 px-8 py-6 max-md:space-y-4 max-md:p-3">
      {error && (
        <div
          role="alert"
          className={
            "flex flex-wrap items-center gap-3 rounded-lg border " +
            "border-red-500/25 bg-red-500/[0.06] p-3 text-sm " +
            "text-red-300"
          }
        >
          <span className="min-w-0 flex-1">{error}</span>
          <button className="btn btn-sm" onClick={() => run(async () => {})}>
            Retry
          </button>
        </div>
      )}
      {issue && (
        <>
          <div className="space-y-2">
            <nav
              className={
                "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 " +
                "text-xs leading-4 text-[var(--jr-muted)]"
              }
            >
              <Link
                to={`/p/${projectId}`}
                className="inline-flex min-w-0 items-center gap-1.5 hover:underline"
              >
                <ProjectAvatar pick={project} size="xs" />
                <span className="truncate">{project?.name}</span>
              </Link>
              <span>/</span>
              {issue.parent && (
                <>
                  <Link
                    className="hover:underline"
                    to={`/k/${encodeURIComponent(`${projectId}:${issue.parent.key}`)}`}
                  >
                    <IssueKey issueKey={issue.parent.key} type={issue.parent.type} />
                  </Link>
                  <span>/</span>
                </>
              )}
              <span>
                <IssueKey issueKey={issue.key} type={issue.type} />
              </span>
              <button
                className="icon-btn hover-reveal"
                aria-label="Copy issue key"
                title="Copy key"
                onClick={() =>
                  navigator.clipboard.writeText(issue.key).then(
                    () => toast("Key copied", "ok"),
                    () => toast("Could not copy key", "error"),
                  )
                }
              >
                <Copy size={12} />
              </button>
            </nav>
            <h1 className="text-[1.5rem] font-[653] leading-7 text-[var(--jr-text)] max-md:text-lg">
              {issue.summary}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <details className="relative">
              <summary
                aria-label={`Status: ${issue.status}`}
                className={
                  "flex min-h-[1.75rem] cursor-pointer list-none " +
                  "items-center [&::-webkit-details-marker]:hidden"
                }
              >
                <span
                  className="jr-lozenge !h-8 gap-1 !rounded !px-3 text-[0.875rem] font-medium"
                  data-cat={cat}
                >
                  {issue.status}
                  <ChevronDown size={16} />
                </span>
              </summary>
              <div className="jr-pop absolute left-0 top-full z-30 mt-1.5 min-w-56">
                {transitions.map((transition) => (
                  <button
                    key={transition.id}
                    disabled={busy}
                    className="jr-option text-[0.875rem] max-md:min-h-[2.75rem]"
                    onClick={(event) => {
                      event.currentTarget.closest("details")?.removeAttribute("open");
                      run(() =>
                        api.rpc(nodeId, "jira.transition", {
                          key: issueKey,
                          id: transition.id,
                        }),
                      );
                    }}
                  >
                    <span className="min-w-0 flex-1 truncate">{transition.name}</span>
                    <span
                      className="jr-lozenge"
                      data-cat={statusCategory(undefined, transition.to?.name || transition.name)}
                    >
                      {transition.to?.name || transition.name}
                    </span>
                  </button>
                ))}
                {!transitions.length && (
                  <p className="p-2 text-xs text-zinc-500">No transitions available</p>
                )}
              </div>
            </details>
            <button
              className={
                "jr-btn !bg-[#669df1] !text-[#1f1f21] " +
                "hover:!bg-[#8fb8f6] [&_svg]:!text-[#1f1f21]"
              }
              onClick={startChat}
            >
              <MessageSquarePlus size={13} />
              Start chat
            </button>
            <a
              href={issue.url}
              target="_blank"
              rel="noreferrer"
              className="jr-btn"
              aria-label="Open in Jira"
              title="Open in Jira"
            >
              <JiraIcon size={13} />
              <span className="max-sm:hidden">Open in Jira</span>
            </a>
            <button
              className="jr-btn w-8 !px-0 justify-center"
              aria-label="More issue actions"
              onClick={(event) => menuBelow(event.currentTarget, moreItems)}
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
          <div className="jira-detail-columns grid items-start gap-6">
            <div className="min-w-0 space-y-6">
              <section>
                <h2 className={sectionTitle}>Description</h2>
                {issue.description_md || issue.description ? (
                  <Markdown
                    text={hardBreaks(issue.description_md || issue.description || "")}
                    className="jr-doc overflow-x-auto"
                  />
                ) : (
                  <p className="text-[0.875rem] text-[var(--jr-muted)]">No description.</p>
                )}
              </section>
              {!!issue.subtasks?.length && (
                <section>
                  <div className="mb-2 flex items-center gap-2">
                    <h2 className="text-base font-semibold leading-5 text-[var(--jr-text)]">
                      Subtasks
                    </h2>
                    <span className="ml-auto text-xs text-[var(--jr-muted)]">
                      {
                        issue.subtasks.filter((subtask) => subtask.status_category === "done")
                          .length
                      }
                      /{issue.subtasks.length} done
                    </span>
                  </div>
                  <ProgressBar
                    label="Subtask progress"
                    total={issue.subtasks.length}
                    done={
                      issue.subtasks.filter((subtask) => subtask.status_category === "done").length
                    }
                    tone="bg-emerald-400/80"
                    className="mb-1"
                  />
                  <div className="jr-panel overflow-hidden">{issue.subtasks.map(issueRow)}</div>
                </section>
              )}
              {!!issue.links?.length && (
                <section>
                  <h2 className={groupTitle}>Linked work items</h2>
                  {[...new Set(issue.links.map((link) => link.label))].map((label) => (
                    <div key={label}>
                      <h3
                        className={
                          "mb-1 mt-3 text-xs font-semibold leading-4 " + "text-[var(--jr-text)]"
                        }
                      >
                        {label}
                      </h3>
                      <div className="jr-panel overflow-hidden">
                        {issue
                          .links!.filter((link) => link.label === label)
                          .map((link) => issueRow({ ...link, type: link.type_name }))}
                      </div>
                    </div>
                  ))}
                </section>
              )}
              {!!issue.attachments?.length && (
                <section>
                  <h2 className={groupTitle}>Attachments</h2>
                  <div className="flex flex-wrap gap-2">
                    {issue.attachments.map((attachment, i) => {
                      const Icon = attachment.mime.startsWith("image/")
                        ? FileImage
                        : attachment.mime.includes("json") || attachment.mime.includes("javascript")
                          ? FileCode
                          : attachment.mime.startsWith("text/")
                            ? FileText
                            : Paperclip;
                      return (
                        <div
                          key={i}
                          className={
                            "flex min-w-0 max-w-full items-center gap-3 rounded-lg " +
                            "border border-line bg-raised px-3 py-2"
                          }
                        >
                          <Icon size={18} className="shrink-0 text-zinc-400" />
                          <div className="min-w-0">
                            <p className="truncate text-xs text-zinc-200">{attachment.filename}</p>
                            <p className="mt-0.5 text-2xs text-zinc-500">
                              {(attachment.size / 1024).toFixed(1)} KB · {ago(attachment.created)} ·{" "}
                              {attachment.author}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
              <section>
                <h2 className={groupTitle}>Activity</h2>
                <div
                  className={
                    "mb-4 inline-flex max-w-full gap-0.5 overflow-x-auto " +
                    "rounded border border-[rgba(227,228,242,0.12)] p-0.5 " +
                    "scrollbar-none"
                  }
                  role="tablist"
                >
                  {ACTIVITY_TABS.map((tab) => (
                    <button
                      key={tab}
                      role="tab"
                      aria-selected={activity === tab}
                      className={cn(
                        "h-7 shrink-0 whitespace-nowrap rounded-[3px] border " +
                          "px-2.5 text-[0.875rem] leading-5 transition-colors " +
                          "max-md:min-h-[2.75rem]",
                        activity === tab
                          ? "border-[var(--jr-link)] bg-[var(--jr-sel)] text-[var(--jr-link)]"
                          : "border-transparent text-[var(--jr-text)] hover:bg-[var(--jr-hover)]",
                      )}
                      onClick={() => setActivity(tab)}
                    >
                      {tab}
                      {tab === "Comments"
                        ? ` (${issue.comments?.length || 0})`
                        : tab === "Mordecai chats"
                          ? ` (${chats.length})`
                          : ""}
                    </button>
                  ))}
                </div>
                {activity !== "Knowledge" && (
                  <Activity
                    key={`${nodeId}:${issueKey}`}
                    nodeId={nodeId}
                    issueKey={issueKey}
                    tab={activity}
                    comments={issue.comments || []}
                    chats={chats}
                  />
                )}
                {activity === "Comments" && (
                  <div className="mt-4 space-y-2">
                    <textarea
                      className={
                        "min-h-24 w-full rounded-lg border " +
                        "border-[rgba(227,228,242,0.24)] bg-transparent px-4 " +
                        "py-3 text-[0.875rem] leading-5 text-[var(--jr-text)] " +
                        "outline-none placeholder:text-[var(--jr-muted)] " +
                        "focus:border-[var(--jr-link)]"
                      }
                      aria-label="New comment"
                      placeholder="Add a comment… Markdown supported. Ctrl+Enter to send."
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      onKeyDown={(event) => {
                        if (
                          (event.ctrlKey || event.metaKey) &&
                          event.key === "Enter" &&
                          comment.trim() &&
                          !busy
                        ) {
                          event.preventDefault();
                          send();
                        }
                      }}
                    />
                    <button
                      className={
                        "jr-btn !bg-[#669df1] !text-[#1f1f21] " +
                        "disabled:opacity-50 [&_svg]:!text-[#1f1f21]"
                      }
                      disabled={busy || !comment.trim()}
                      onClick={send}
                    >
                      <Send size={13} />
                      Comment
                    </button>
                  </div>
                )}
                {activity === "Knowledge" &&
                  (ticket?.digest_md ? (
                    <DigestSummary md={ticket.digest_md} />
                  ) : (
                    <p className="text-xs text-zinc-500">
                      No digest yet. Analyze linked chats to build ticket knowledge.
                    </p>
                  ))}
              </section>
            </div>
            <aside className="min-w-0 space-y-4">
              <details key={mobile ? "m" : "d"} open={!mobile} className="jr-panel group">
                <summary
                  className={
                    "flex h-12 cursor-pointer list-none items-center gap-2 " +
                    "px-4 text-base font-medium leading-5 " +
                    "text-[var(--jr-text)] " +
                    "[&::-webkit-details-marker]:hidden"
                  }
                >
                  <ChevronDown
                    size={16}
                    className={
                      "-rotate-90 text-[var(--jr-muted)] transition-transform " +
                      "group-open:rotate-0"
                    }
                  />
                  Details
                </summary>
                <dl className="border-t border-[rgba(227,228,242,0.12)] px-4 py-2">
                  {(
                    [
                      [
                        "Assignee",
                        <span
                          className={cn(
                            "flex items-center gap-2",
                            !issue.assignee && "text-[var(--jr-muted)]",
                          )}
                        >
                          <span className="jr-av inline-flex">
                            <Avatar name={issue.assignee} size={24} />
                          </span>
                          {issue.assignee || "Unassigned"}
                        </span>,
                      ],
                      [
                        "Reporter",
                        issue.reporter ? (
                          <span className="flex items-center gap-2">
                            <span className="jr-av inline-flex">
                              <Avatar name={issue.reporter} size={24} />
                            </span>
                            {issue.reporter}
                          </span>
                        ) : null,
                      ],
                      [
                        "Priority",
                        issue.priority ? (
                          <span className="flex items-center gap-2">
                            <PriorityIcon priority={issue.priority} />
                            {issue.priority}
                          </span>
                        ) : null,
                      ],
                      [
                        "Labels",
                        issue.labels?.length ? (
                          <span className="flex flex-wrap gap-1">
                            {issue.labels.map((label) => (
                              <span key={label} className="jr-tag">
                                {label}
                              </span>
                            ))}
                          </span>
                        ) : null,
                      ],
                      [
                        "Story Points",
                        issue.story_points != null ? (
                          <span className="jr-badge">{issue.story_points}</span>
                        ) : null,
                      ],
                      [
                        "Components",
                        issue.components?.length ? (
                          <span className="flex flex-wrap gap-1">
                            {issue.components.map((component) => (
                              <span key={component} className="jr-tag">
                                {component}
                              </span>
                            ))}
                          </span>
                        ) : null,
                      ],
                      [
                        "Parent",
                        issue.parent ? (
                          <Link
                            to={`/k/${encodeURIComponent(`${projectId}:${issue.parent.key}`)}`}
                            className="jr-tag gap-1 hover:underline"
                          >
                            <IssueKey issueKey={issue.parent.key} type={issue.parent.type} />
                          </Link>
                        ) : null,
                      ],
                      [
                        "Fix versions",
                        issue.fix_versions?.length ? (
                          <span className="flex flex-wrap gap-1">
                            {issue.fix_versions.map((fix_version) => (
                              <span key={fix_version} className="jr-tag">
                                {fix_version}
                              </span>
                            ))}
                          </span>
                        ) : null,
                      ],
                      [
                        "Sprint",
                        issue.sprint ? (
                          <span className="text-[var(--jr-link)]">{issue.sprint}</span>
                        ) : null,
                      ],
                      [
                        "Due date",
                        issue.due ? (
                          <span
                            className={
                              new Date(issue.due).getTime() < Date.now() &&
                              issue.status_category !== "done"
                                ? "text-[#fd9891]"
                                : ""
                            }
                          >
                            {issue.due}
                          </span>
                        ) : null,
                      ],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="jr-field">
                      <dt>{label}</dt>
                      <dd className="min-w-0">
                        {value || <span className="text-[var(--jr-muted)]">None</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
              <p className="px-1 text-xs leading-4 text-[var(--jr-muted)]">
                <span title={issue.created}>
                  Created {issue.created ? ago(issue.created) : "—"}
                </span>
                <br />
                <span title={issue.updated}>
                  Updated {issue.updated ? ago(issue.updated) : "—"}
                </span>
              </p>
              <section className="jr-panel space-y-2.5 p-4 text-[0.875rem] leading-5">
                <h2 className="text-base font-medium text-[var(--jr-text)]">Mordecai</h2>
                <div className="flex min-w-0 items-center gap-2 text-[var(--jr-text)]">
                  {ws ? (
                    <Link
                      to={`/w/${ws.id}`}
                      className="flex min-w-0 items-center gap-2 hover:text-white"
                    >
                      <WorkstreamAvatar pick={ws} size="sm" />
                      <span className="truncate">{ws.name}</span>
                    </Link>
                  ) : (
                    <span className="text-zinc-500">Unsorted</span>
                  )}
                  <button
                    className="ml-auto shrink-0 text-xs text-zinc-400 hover:text-zinc-100"
                    onClick={() => setActivity("Mordecai chats")}
                  >
                    {chats.length} chat{chats.length === 1 ? "" : "s"}
                  </button>
                </div>
                <div className="text-zinc-500">
                  <div className="flex items-center gap-2">
                    Last analysis
                    {analysis?.result?.outcome ? (
                      <OutcomePill outcome={analysis.result.outcome} />
                    ) : (
                      <span className="text-zinc-400">
                        {latestAnalyzed ? "Analyzed" : "None yet"}
                      </span>
                    )}
                  </div>
                  {analysis?.result?.one_line && (
                    <p className="mt-1.5 leading-relaxed text-zinc-400">
                      {analysis.result.one_line}
                    </p>
                  )}
                </div>
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
