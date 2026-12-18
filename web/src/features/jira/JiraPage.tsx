import { rememberIssueTypes } from "./cache";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Columns3, List, List as ListIcon, RefreshCw, Search, X } from "lucide-react";
import { api } from "@/api/client";
import type { JiraIssueSummary, JiraTransition } from "@/types";
import { cn, load, save } from "@/lib/util";
import { toast } from "@/components/ui/Dialogs";
import {
  Avatar,
  boardTransition,
  IssueKey,
  IssueTypeIcon,
  PriorityIcon,
  statusCategory,
  StatusLozenge,
} from "@/features/jira";
import IssueDetail from "@/features/jira/IssueDetail";
import SprintBoard from "@/features/jira/SprintBoard";
import BoardPicker from "@/features/jira/BoardPicker";
import { useUsageView } from "@/lib/usage";
import { ago } from "@/lib/format/time";
import { DEFAULT_JQL, filters, Group } from "@/features/jira/jiraSearchUtil";
import { useStore } from "@/store/storeContext";
import { ProjectAvatar } from "@/components/ui/avatars";
import { capitalize } from "@/lib/format/text";

function JiraSearch({
  projectId,
  onChooseBoard,
}: {
  projectId: string;
  onChooseBoard?: () => void;
}) {
  const store = useStore(),
    projectItem = store.project(projectId),
    node = store.state.nodes.find((node) => node.id === projectItem?.node_id);
  const [jql, setJql] = useState(() => load<string>(`sw.jql.${projectId}`, DEFAULT_JQL)),
    [applied, setApplied] = useState(jql),
    [saved, setSaved] = useState(() => load<string[]>(`sw.jql.saved.${projectId}`, []));
  const [issues, setIssues] = useState<JiraIssueSummary[] | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [openKey, setOpenKey] = useState<string | null>(null),
    [search, setSearch] = useState(""),
    [view, setView] = useState("List"),
    [group, setGroup] = useState("None"),
    [showJql, setShowJql] = useState(false),
    [updated, setUpdated] = useState<string>(),
    [sort, setSort] = useState("updated"),
    [ascending, setAscending] = useState(false),
    [focus, setFocus] = useState(-1),
    [chatFilter, setChatFilter] = useState<string | null>(null);
  const [drag, setDrag] = useState<{
      key: string;
      transitions: JiraTransition[] | null;
    } | null>(null),
    [moving, setMoving] = useState(false),
    [width, setWidth] = useState(900);
  const [boardTargets, setBoardTargets] = useState<string[]>([]);
  useEffect(() => {
    if (view !== "Board" || !issues?.length || !node?.online) return;
    let live = true;
    api
      .rpc<{ transitions: JiraTransition[] }>(node.id, "jira.transitions", {
        key: issues[0].key,
      })
      .then(
        (data) => {
          if (live)
            setBoardTargets(
              (data?.transitions || []).flatMap((jiraTransition) =>
                jiraTransition.to?.name ? [jiraTransition.to.name] : [],
              ),
            );
        },
        () => {},
      );
    return () => {
      live = false;
    };
  }, [view, node?.id, node?.online, issues?.[0]?.key, applied]);
  const epoch = useRef(0);
  const dragRequest = useRef<Promise<JiraTransition[]> | null>(null);
  const deniedDrop = useRef<string | null>(null);
  const fetchIssues = useCallback(
    async (text: string, fresh = false) => {
      if (!node?.online || !node.features?.includes("jira")) return;
      const request = ++epoch.current;
      setLoading(true);
      try {
        const rpcItem = await api.rpc<{ issues: JiraIssueSummary[] }>(
          node.id,
          "jira.search",
          { jql: text, max: 100, fields_preset: "board" },
          { fresh },
        );
        if (request === epoch.current) {
          setIssues(rpcItem?.issues || []);
          rememberIssueTypes(projectId, rpcItem?.issues || []);
          setError("");
          setUpdated(new Date().toISOString());
        }
      } catch (error: any) {
        if (request === epoch.current) setError(error.message);
      } finally {
        if (request === epoch.current) setLoading(false);
      }
    },
    [node?.id, node?.online, node?.features?.join()],
  );
  useEffect(() => {
    fetchIssues(applied);
    return () => {
      epoch.current++;
    };
  }, [fetchIssues, applied]);
  useEffect(() => {
    store.loadKnowledge(projectId);
  }, [projectId]);
  useEffect(() => {
    if (!openKey) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenKey(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [openKey]);
  const chats = (key: string) =>
    store.state.sessions.filter(
      (session) => session.project_id === projectId && session.ticket_keys?.includes(key),
    );
  const workstream = (key: string) =>
    store.workstream(
      store.knowledge[projectId]?.tickets.find((ticket) => ticket.key === key)?.workstream_id ||
        chats(key).find((chat) => chat.workstream_id)?.workstream_id,
    );
  const rows = useMemo(
    () =>
      [...(issues || [])]
        .filter(
          (i) =>
            (!chatFilter || i.key === chatFilter) &&
            `${i.key} ${i.summary} ${(i.labels || []).join(" ")} ${i.assignee || ""}`
              .toLowerCase()
              .includes(search.toLowerCase()),
        )
        .sort((first, second) => {
          const value = (i: JiraIssueSummary) =>
            sort === "chats"
              ? chats(i.key).length
              : sort === "workstream"
                ? workstream(i.key)?.name || ""
                : String(i[sort as keyof JiraIssueSummary] || "");
          const av = value(first),
            bv = value(second);
          return (
            (typeof av === "number" && typeof bv === "number"
              ? av - bv
              : String(av).localeCompare(String(bv), undefined, {
                  numeric: true,
                })) * (ascending ? 1 : -1)
          );
        }),
    [
      issues,
      search,
      sort,
      ascending,
      chatFilter,
      store.state.sessions,
      store.knowledge,
      store.state.workstreams,
    ],
  );
  useEffect(() => {
    if (focus >= 0 && view === "List")
      document
        .querySelector(`tr[data-issue="${rows[focus]?.key}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [focus, view, rows[focus]?.key]);
  const groups = useMemo(() => {
    const result = new Map<string, JiraIssueSummary[]>();
    for (const i of rows) {
      const key =
        group === "Status"
          ? i.status
          : group === "Assignee"
            ? i.assignee || "Unassigned"
            : group === "Workstream"
              ? workstream(i.key)?.name || "Unsorted"
              : "";
      result.set(key, [...(result.get(key) || []), i]);
    }
    return [...result];
  }, [rows, group, store.knowledge]);
  const statuses = [...new Set([...(issues || []).map((i) => i.status), ...boardTargets])].sort(
    (first, second) => {
      const rank = (name: string) =>
        ({ new: 0, indeterminate: 1, done: 2 })[
          statusCategory(issues?.find((i) => i.status === name)?.status_category, name)
        ];
      return rank(first) - rank(second) || first.localeCompare(second);
    },
  );
  const apply = (text: string) => {
    setJql(text);
    save(`sw.jql.${projectId}`, text);
    if (text === applied) fetchIssues(text);
    else setApplied(text);
  };
  const startDrag = (key: string) => {
    deniedDrop.current = null;
    setDrag({ key, transitions: null });
    const request = api
      .rpc<{ transitions: JiraTransition[] }>(node!.id, "jira.transitions", {
        key,
      })
      .then((data) => data?.transitions || []);
    dragRequest.current = request;
    request.then(
      (transitions) => setDrag((data) => (data?.key === key ? { ...data, transitions } : data)),
      (error: Error) => {
        toast(error.message, "error");
        setDrag(null);
      },
    );
  };
  const drop = async (status: string) => {
    if (!drag || moving) return;
    const key = drag.key;
    const pending = dragRequest.current;
    deniedDrop.current = null;
    setDrag(null);
    setMoving(true);
    let available: JiraTransition[];
    try {
      available = drag.transitions ?? (await pending) ?? [];
    } catch {
      setMoving(false);
      return;
    }
    const boardTransitionItem = boardTransition(available, status);
    if (!boardTransitionItem) {
      toast(`No transition to ${status} is available`, "error");
      setMoving(false);
      return;
    }
    const before = issues?.find((i) => i.key === key);
    setIssues(
      (prev) =>
        prev?.map((i) =>
          i.key === key
            ? {
                ...i,
                status,
                status_category:
                  issues?.find((issue) => issue.status === status)?.status_category ||
                  statusCategory(undefined, status),
              }
            : i,
        ) || null,
    );
    try {
      await api.rpc(node!.id, "jira.transition", { key, id: boardTransitionItem.id });
      await fetchIssues(applied);
    } catch (error: any) {
      setIssues((prev) => prev?.map((i) => (i.key === key && before ? before : i)) || null);
      toast(`Move failed: ${error.message}`, "error");
    } finally {
      setMoving(false);
    }
  };
  const labels = (i: JiraIssueSummary) => (
    <span className="flex flex-wrap gap-1">
      {i.labels?.map((label) => (
        <span key={label} className="rounded bg-blue-400/10 px-1.5 py-0.5 text-3xs text-blue-200">
          {label}
        </span>
      ))}
    </span>
  );
  const headers = [
    ["type", "Type"],
    ["key", "Key"],
    ["summary", "Summary"],
    ["status", "Status"],
    ["priority", "Priority"],
    ["assignee", "Assignee"],
    ["updated", "Updated"],
    ["chats", "Chats"],
    ["workstream", "Workstream"],
  ];
  if (!projectItem || !node) return <div className="p-6 text-zinc-500">Project not found.</div>;
  return (
    <div
      className="relative flex h-full flex-col"
      onKeyDown={(event) => {
        if (openKey || /INPUT|TEXTAREA|SELECT/.test((event.target as HTMLElement).tagName)) return;
        if (event.key === "j" || event.key === "k") {
          event.preventDefault();
          setFocus((count) =>
            Math.max(0, Math.min(rows.length - 1, count + (event.key === "j" ? 1 : -1))),
          );
        }
        if (
          event.key === "Enter" &&
          !event.nativeEvent.isComposing &&
          event.nativeEvent.keyCode !== 229 &&
          rows[focus]
        )
          setOpenKey(rows[focus].key);
      }}
      tabIndex={0}
    >
      <header
        className={
          "space-y-4 border-b border-zinc-800 px-5 py-4 max-md:space-y-2.5 max-md:px-3 " +
          "max-md:py-3"
        }
      >
        <div className="flex items-center gap-3">
          <span className="max-md:hidden">
            <ProjectAvatar pick={projectItem} size="md" />
          </span>
          <h1 className="min-w-0 truncate text-lg font-semibold max-md:text-md">
            {projectItem.name} · Jira
          </h1>
          <span className="shrink-0 text-xs text-zinc-500">{issues?.length || 0} issues</span>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {onChooseBoard && (
              <button className="btn gap-1.5 text-xs" onClick={onChooseBoard}>
                <Columns3 size={13} />
                Use a board
              </button>
            )}
            <span className="text-2xs text-zinc-500 max-md:hidden" title={updated}>
              {updated ? `Updated ${ago(updated)}` : ""}
            </span>
            <button
              className="btn"
              aria-label="Refresh"
              disabled={loading || !node.online}
              onClick={() => fetchIssues(applied, true)}
            >
              <RefreshCw size={14} className={cn(loading && "animate-spin")} />
            </button>
          </div>
        </div>
        <div
          className={
            "flex flex-wrap gap-2 max-md:flex-nowrap max-md:overflow-x-auto " +
            "max-md:scrollbar-none"
          }
        >
          <div className="relative min-w-48 flex-1 max-md:hidden">
            <Search size={14} className="absolute left-3 top-2.5 text-zinc-500" />
            <input
              className="input pl-9"
              aria-label="Search issues"
              placeholder="Search issues…"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setFocus(-1);
              }}
            />
          </div>
          {Object.entries(filters).map(([label, value]) => (
            <button
              key={label}
              className={cn(
                "btn shrink-0 text-xs",
                applied === value && "border-blue-500/40 bg-blue-500/10 text-blue-200",
              )}
              onClick={() => apply(value)}
            >
              {label}
            </button>
          ))}
          <button
            className="btn shrink-0 font-mono"
            aria-pressed={showJql}
            onClick={() => setShowJql((flag) => !flag)}
          >
            JQL
          </button>
        </div>
        {showJql && (
          <div className="space-y-2">
            <div className="flex gap-2">
              <input
                className="input flex-1 font-mono"
                aria-label="JQL"
                value={jql}
                onChange={(event) => setJql(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.nativeEvent.isComposing &&
                    event.nativeEvent.keyCode !== 229
                  )
                    apply(jql.trim() || DEFAULT_JQL);
                }}
              />
              <button className="btn btn-primary" onClick={() => apply(jql.trim() || DEFAULT_JQL)}>
                Search
              </button>
              <button
                className="btn"
                disabled={saved.includes(jql) || !jql.trim()}
                onClick={() => {
                  const next = [...saved, jql];
                  setSaved(next);
                  save(`sw.jql.saved.${projectId}`, next);
                }}
              >
                Save
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {saved.map((text) => (
                <span className="badge" key={text}>
                  <button className="max-w-72 truncate" onClick={() => apply(text)}>
                    {text}
                  </button>
                  <button
                    aria-label="Remove saved query"
                    onClick={() => {
                      const next = saved.filter((textItem) => textItem !== text);
                      setSaved(next);
                      save(`sw.jql.saved.${projectId}`, next);
                    }}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="flex items-center gap-3 max-md:flex-wrap max-md:gap-2">
          <div className="flex rounded border border-zinc-700 p-0.5">
            {["List", "Board"].map((text) => (
              <button
                key={text}
                aria-pressed={view === text}
                className={cn(
                  "flex items-center gap-1.5 rounded px-3 py-1 text-xs",
                  view === text ? "bg-zinc-700 text-white" : "text-zinc-400",
                )}
                onClick={() => setView(text)}
              >
                {text === "List" ? <List size={14} /> : <Columns3 size={14} />} {text}
              </button>
            ))}
          </div>
          <div className="relative min-w-0 basis-full md:hidden max-md:order-last">
            <Search size={14} className="absolute left-2.5 top-2.5 text-zinc-500" />
            <input
              className="input pl-8"
              aria-label="Search issues"
              placeholder="Search…"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setFocus(-1);
              }}
            />
          </div>
          <label className="ml-auto flex shrink-0 items-center gap-2 text-xs text-zinc-500">
            <span className="max-md:hidden">Group by</span>
            <select
              aria-label="Group by"
              className="input w-auto py-1"
              value={group}
              onChange={(event) => setGroup(event.target.value)}
            >
              {["None", "Status", "Workstream", "Assignee"].map((text) => (
                <option key={text}>{text}</option>
              ))}
            </select>
          </label>
          {chatFilter && (
            <button className="badge" onClick={() => setChatFilter(null)}>
              Chats on {chatFilter} <X size={12} />
            </button>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        {!node.online || !node.features?.includes("jira") ? (
          <div className="m-6 rounded-lg border border-zinc-700 p-6 text-sm text-zinc-400">
            {!node.online
              ? `Node ${node.hostname} is offline. Reconnect the laptop to load Jira.`
              : "Jira is not configured on this node."}
          </div>
        ) : (
          <>
            {error && (
              <div
                role="alert"
                className="m-4 rounded border border-red-800 bg-red-500/10 p-3 text-red-300"
              >
                {error}
              </div>
            )}
            {!issues && !error && (
              <div className="space-y-3 p-6" aria-label="Loading issues">
                {Array.from({ length: 7 }, (_, i) => (
                  <div key={i} className="skeleton h-10 w-full" />
                ))}
              </div>
            )}
            {issues && rows.length === 0 && (
              <div className="p-10 text-center text-sm text-zinc-500">No issues match.</div>
            )}
            {view === "List" && issues && (
              <ul className="divide-y divide-line md:hidden">
                {groups.flatMap(([name, items]) => [
                  ...(name
                    ? [
                        <li
                          key={`g:${name}`}
                          className="bg-zinc-900/80 px-3 py-1.5 text-xs font-semibold text-zinc-300"
                        >
                          {name}
                        </li>,
                      ]
                    : []),
                  ...items.map((i) => (
                    <li key={i.key}>
                      <button
                        className="block w-full px-3 py-2.5 text-left active:bg-white/[0.04]"
                        onClick={() => setOpenKey(i.key)}
                      >
                        <span className="flex items-center gap-2 text-2xs">
                          <IssueTypeIcon type={i.type} />
                          <span className="font-mono text-zinc-400">{i.key}</span>
                          <PriorityIcon priority={i.priority} />
                          <span className="ml-auto">
                            <StatusLozenge status={i.status} category={i.status_category} />
                          </span>
                        </span>
                        <span className="mt-1 block text-sm leading-snug text-zinc-200">
                          {i.summary}
                        </span>
                        <span className="mt-1.5 flex items-center gap-2 text-2xs text-zinc-500">
                          <Avatar name={i.assignee} size={16} />
                          <span className="truncate">{i.assignee || "Unassigned"}</span>
                          <span>· {ago(i.updated)}</span>
                          {chats(i.key).length > 0 && (
                            <span className="text-blue-300">· {chats(i.key).length} chats</span>
                          )}
                          <span
                            className="ml-auto truncate"
                            style={{ color: workstream(i.key)?.color }}
                          >
                            {workstream(i.key)?.name || "Unsorted"}
                          </span>
                        </span>
                      </button>
                    </li>
                  )),
                ])}
              </ul>
            )}
            {view === "List" && issues && (
              <table className="w-full min-w-[65.625rem] text-left text-xs max-md:hidden">
                <thead className="sticky top-0 z-10 bg-zinc-900 text-zinc-400">
                  <tr>
                    {headers.map(([key, label]) => (
                      <th
                        key={key}
                        aria-sort={sort === key ? (ascending ? "ascending" : "descending") : "none"}
                        className="px-3 py-3 font-medium"
                      >
                        <button
                          onClick={() => {
                            setAscending(sort === key ? !ascending : true);
                            setSort(key);
                          }}
                        >
                          {label} {sort === key ? (ascending ? "↑" : "↓") : ""}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {groups.map(([name, items]) => (
                    <Group key={name} name={name}>
                      {items.map((i) => (
                        <tr
                          key={i.key}
                          data-issue={i.key}
                          tabIndex={0}
                          className={cn(
                            "cursor-pointer border-b border-white/[.04] hover:bg-white/[.04]",
                            rows[focus]?.key === i.key && "bg-blue-500/10",
                          )}
                          onClick={() => setOpenKey(i.key)}
                          onKeyDown={(event) => {
                            if (
                              event.key === "Enter" &&
                              !event.nativeEvent.isComposing &&
                              event.nativeEvent.keyCode !== 229
                            ) {
                              event.stopPropagation();
                              setOpenKey(i.key);
                            }
                          }}
                        >
                          <td className="px-3 py-3">
                            <IssueTypeIcon type={i.type} />
                          </td>
                          <td className="whitespace-nowrap px-3 font-mono text-zinc-400">
                            {i.key}
                          </td>
                          <td className="min-w-64 px-3 py-3">
                            <span className="mb-1 block text-sm text-zinc-200">{i.summary}</span>
                            {labels(i)}
                          </td>
                          <td className="px-3">
                            <StatusLozenge status={i.status} category={i.status_category} />
                          </td>
                          <td className="px-3">
                            <PriorityIcon priority={i.priority} />
                          </td>
                          <td className="px-3">
                            <span className="flex items-center gap-2 whitespace-nowrap">
                              <Avatar name={i.assignee} />
                              {i.assignee || "Unassigned"}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3" title={i.updated}>
                            {capitalize(ago(i.updated))}
                          </td>
                          <td className="px-3">
                            <button
                              className="rounded bg-zinc-800 px-2 py-1 text-blue-200"
                              aria-label={`Filter chats for ${i.key}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                setChatFilter(i.key);
                              }}
                            >
                              {chats(i.key).length}
                            </button>
                          </td>
                          <td className="px-3">
                            <span
                              className="whitespace-nowrap rounded bg-white/5 px-2 py-1"
                              style={{ color: workstream(i.key)?.color }}
                            >
                              {workstream(i.key)?.name || "Unsorted"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </Group>
                  ))}
                </tbody>
              </table>
            )}
            {view === "Board" && (
              <div className="space-y-5 p-5 max-md:p-2">
                {(group === "Status" || group === "None" ? [["", rows] as const] : groups).map(
                  ([groupName, groupRows]) => (
                    <section key={groupName}>
                      {groupName && <h2 className="mb-3 text-sm text-zinc-400">{groupName}</h2>}
                      <div
                        className={
                          "flex min-h-96 gap-4 max-md:snap-x max-md:snap-mandatory " +
                          "max-md:gap-2 max-md:overflow-x-auto max-md:scrollbar-none"
                        }
                      >
                        {statuses.map((status) => {
                          const cards = groupRows.filter((i) => i.status === status),
                            allowed = !!drag && !!boardTransition(drag.transitions || [], status);
                          return (
                            <section
                              key={status}
                              data-status={status}
                              aria-label={`${status} column`}
                              className={cn(
                                "min-w-64 flex-1 rounded-lg bg-zinc-900/70 p-3 " +
                                  "max-md:w-[85%] max-md:min-w-0 max-md:flex-none " +
                                  "max-md:snap-start max-md:p-2",
                                drag &&
                                  (allowed ? "ring-1 ring-blue-400/30" : "cursor-not-allowed"),
                              )}
                              onDragOver={(event) => {
                                event.preventDefault();
                                const pending = !!drag && drag.transitions === null;
                                deniedDrop.current = !pending && !allowed ? status : null;
                                event.dataTransfer.dropEffect =
                                  allowed || pending ? "move" : "none";
                              }}
                              onDrop={(event) => {
                                event.preventDefault();
                                drop(status);
                              }}
                            >
                              <h2
                                className={
                                  "mb-4 flex items-center gap-2 text-xs font-semibold " +
                                  "uppercase text-zinc-400"
                                }
                              >
                                {status}
                                <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-3xs">
                                  {cards.length}
                                </span>
                              </h2>
                              <div className="space-y-2">
                                {cards.map((i) => (
                                  <article
                                    key={i.key}
                                    data-issue={i.key}
                                    draggable={!moving}
                                    onDragStart={(event) => {
                                      event.dataTransfer.setData("text/plain", i.key);
                                      event.dataTransfer.effectAllowed = "move";
                                      startDrag(i.key);
                                    }}
                                    onDragEnd={() => {
                                      if (deniedDrop.current)
                                        toast(
                                          `No transition to ${deniedDrop.current} is available`,
                                          "error",
                                        );
                                      deniedDrop.current = null;
                                      setDrag(null);
                                    }}
                                    className={
                                      "cursor-grab rounded-md border " +
                                      "border-zinc-700/70 bg-zinc-800/80 p-3 shadow-sm " +
                                      "hover:border-zinc-500"
                                    }
                                  >
                                    <button
                                      className={
                                        "mb-3 w-full text-left text-sm leading-5 " + "text-zinc-200"
                                      }
                                      onClick={() => setOpenKey(i.key)}
                                    >
                                      {i.summary}
                                    </button>
                                    {labels(i)}
                                    {i.parent_key && (
                                      <div className="mt-2 text-3xs text-purple-300">
                                        <IssueKey issueKey={i.parent_key} type="Epic" />
                                      </div>
                                    )}
                                    <div className="mt-4 flex items-center gap-2 text-zinc-400">
                                      <button onClick={() => setOpenKey(i.key)}>
                                        <IssueKey issueKey={i.key} type={i.type} />
                                      </button>
                                      <PriorityIcon priority={i.priority} />
                                      <button
                                        className="ml-auto text-3xs text-blue-200"
                                        onClick={() => {
                                          setChatFilter(i.key);
                                          setView("List");
                                        }}
                                      >
                                        {chats(i.key).length} chats
                                      </button>
                                      <Avatar name={i.assignee} />
                                    </div>
                                  </article>
                                ))}
                              </div>
                            </section>
                          );
                        })}
                      </div>
                    </section>
                  ),
                )}
              </div>
            )}
          </>
        )}
      </div>
      {openKey && (
        <aside
          role="dialog"
          aria-label={`Issue ${openKey}`}
          className={
            "absolute inset-y-0 right-0 z-20 flex max-w-full flex-col border-l " +
            "border-zinc-700 bg-canvas shadow-2xl"
          }
          style={{ width }}
        >
          <div
            role="separator"
            aria-label="Resize issue drawer"
            aria-orientation="vertical"
            tabIndex={0}
            className="absolute inset-y-0 left-0 z-30 w-1 cursor-col-resize hover:bg-blue-400/50"
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft")
                setWidth((count) => Math.min(window.innerWidth, count + 40));
              if (event.key === "ArrowRight") setWidth((count) => Math.max(480, count - 40));
            }}
            onPointerDown={(event) => {
              const start = event.clientX,
                initial = width,
                target = event.currentTarget;
              target.setPointerCapture(event.pointerId);
              const move = (ev: PointerEvent) =>
                setWidth(Math.max(480, Math.min(window.innerWidth, initial + start - ev.clientX)));
              const end = () => {
                target.removeEventListener("pointermove", move);
                target.removeEventListener("pointerup", end);
              };
              target.addEventListener("pointermove", move);
              target.addEventListener("pointerup", end);
            }}
          />
          <div className="flex items-center justify-end gap-3 border-b border-zinc-800 px-4 py-2">
            <Link
              className="btn"
              to={`/k/${encodeURIComponent(`${projectId}:${openKey}`)}`}
              onClick={() => store.openTab({ kind: "ticket", id: `${projectId}:${openKey}` })}
            >
              Open full page
            </Link>
            <button aria-label="Close" className="icon-btn" onClick={() => setOpenKey(null)}>
              <X size={16} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <IssueDetail
              key={openKey}
              projectId={projectId}
              nodeId={node.id}
              issueKey={openKey}
              onChanged={() => fetchIssues(applied)}
            />
          </div>
        </aside>
      )}
    </div>
  );
}
export default function JiraPage({ projectId }: { projectId: string }) {
  const store = useStore();
  const projectItem = store.project(projectId);
  const node = store.state.nodes.find((node) => node.id === projectItem?.node_id);
  const [mode, setModeState] = useState<"sprint" | "backlog">(() =>
    load<string>(`sw.jiramode.${projectId}`, "sprint") === "backlog" ? "backlog" : "sprint",
  );
  const setMode = (kind: "sprint" | "backlog") => {
    setModeState(kind);
    save(`sw.jiramode.${projectId}`, kind);
  };
  useUsageView("jira", mode === "sprint" ? "board" : "backlog");
  const [choosing, setChoosing] = useState(false);
  const [listOnly, setListOnlyState] = useState(() => load(`sw.jiralist.${projectId}`, false));
  const setListOnly = (flag: boolean) => {
    setListOnlyState(flag);
    save(`sw.jiralist.${projectId}`, flag);
  };
  if (!projectItem || !node) return <JiraSearch projectId={projectId} />;
  const kanban = load<string>(`sw.jiratype.${projectItem.jira_board}`, "") === "kanban";
  if (!projectItem.jira_board && listOnly && !choosing)
    return (
      <JiraSearch
        projectId={projectId}
        onChooseBoard={() => {
          setListOnly(false);
          setChoosing(true);
        }}
      />
    );
  if (!projectItem.jira_board || choosing)
    return (
      <div className="h-full overflow-y-auto">
        <BoardPicker
          projectId={projectId}
          nodeId={node.id}
          current={projectItem.jira_board}
          onDone={() => setChoosing(false)}
        />
        <div className="text-center">
          {projectItem.jira_board ? (
            <button className="btn" onClick={() => setChoosing(false)}>
              Cancel
            </button>
          ) : (
            <button
              className="text-xs text-zinc-500 hover:text-zinc-300"
              onClick={() => {
                setListOnly(true);
                setChoosing(false);
              }}
            >
              No board? List my tickets instead
            </button>
          )}
        </div>
      </div>
    );
  return (
    <div className="jira flex h-full flex-col bg-[var(--jr-bg)]">
      {/* Jira's space tabs: Backlog and Active sprints (Board on kanban boards). */}
      <div
        role="tablist"
        aria-label="Jira view"
        className="flex shrink-0 items-end gap-4 border-b border-[var(--jr-line)] px-5 max-md:px-3"
      >
        {(
          [
            ["backlog", "Backlog", ListIcon],
            ["sprint", kanban ? "Board" : "Active sprints", Columns3],
          ] as const
        ).map(([kind, label, Icon]) => (
          <button
            key={kind}
            role="radio"
            aria-checked={mode === kind}
            aria-label={kind === "sprint" ? "Board" : "Backlog"}
            onClick={() => setMode(kind)}
            className={cn(
              "-mb-px flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 " +
                "text-sm font-medium transition-colors",
              mode === kind
                ? "border-[var(--jr-link)] text-[var(--jr-link)]"
                : "border-transparent text-[var(--jr-text)] hover:text-[var(--jr-strong)]",
            )}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
        <button
          className="jr-btn mb-1.5 ml-auto shrink-0"
          title="Show a different Jira board here"
          aria-label="Change board"
          onClick={() => setChoosing(true)}
        >
          <Columns3 size={14} />
          <span className="max-sm:hidden">Change board</span>
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <SprintBoard
          projectId={projectId}
          nodeId={node.id}
          boardId={projectItem.jira_board}
          mode={mode}
        />
      </div>
    </div>
  );
}
