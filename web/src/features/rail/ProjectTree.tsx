import { pendingLabel } from "@/features/chat/pending";
import { IssueTypeIcon } from "@/features/jira/index";
import { useMemo, useState, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  CheckSquare,
  GitPullRequest,
  Kanban,
  Clock,
  MessagesSquare,
  Star,
  MoreHorizontal,
  Plus,
  SquareTerminal,
  Inbox,
  Trash2,
  Repeat,
  Telescope,
  AppWindow,
  ChefHat,
  ShoppingCart,
  Unplug,
} from "lucide-react";
import type { Project, Session } from "@/types";
import { type Store } from "@/lib/actions/actionHelpers";
import {
  buildProjectTree,
  createdTime,
  isLive,
  sessionTime,
  type TreeMode,
  type WsBucket,
} from "@/lib/tree";
import { cn } from "@/lib/util";
import { tabKey } from "@/store/StoreProvider";
import { GitHubIcon, JiraIcon, SlackIcon } from "@/components/ui/BrandIcons";
import { menuAt, menuBelow } from "@/components/ui/ContextMenu";
import { VpnDot } from "@/features/shell/Vpn";
import { rem } from "@/lib/format/css";
import { type RailView, type Sel, STALE_MS, DRAG_SESSIONS } from "./railConstants";
import { SessionRow } from "./SessionRow";
import { Row, Chevron, Slot } from "./RailRow";
import { TerminalRow } from "./TerminalRow";
import { deleteTerminals } from "@/lib/actions/terminalActions";
import { moveSessions, star } from "@/lib/actions/sessionActions";
import { projectMenu } from "@/lib/actions/projectActions";
import { ticketMenu } from "@/lib/actions/ticketActions";
import { workstreamMenu } from "@/lib/actions/workstreamActions";
import { Count } from "@/components/ui/status";
import { NodeOutdated, OnlineDot } from "@/components/ui/indicators";
import { ProjectAvatar, WorkstreamAvatar } from "@/components/ui/avatars";

export function ProjectTree({
  project: projectItem,
  ctx: ctxItem,
  text: text,
  mode,
  view,
  showArchived,
  collapsed,
  toggle,
  sel,
  onSessionClick,
  onSessionMenu,
  now,
  order,
  flat,
}: {
  project: Project;
  ctx: Store;
  text: string;
  mode: TreeMode;
  view: RailView;
  showArchived: boolean;
  collapsed: Record<string, boolean>;
  toggle: (text: string, open: boolean) => void;
  sel: Sel;
  onSessionClick: (event: RMouseEvent, session: Session) => void;
  onSessionMenu: (event: RMouseEvent, session: Session) => void;
  now: number;
  order: string[];
  /** Single-project sidebar: no project header, its rows sit at the top level. */
  flat?: boolean;
}) {
  const { state, activeKey, permCount, unread, tabs, ticketsOf } = ctxItem;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const node = state.nodes.find((node) => node.id === projectItem.node_id);
  const tickets = ticketsOf(projectItem.id);
  const openTabs = useMemo(() => new Set(tabs.map(tabKey)), [tabs]);
  const tree = useMemo(
    () =>
      buildProjectTree(projectItem.id, state.sessions, state.terminals, state.workstreams, {
        filter: text,
        mode,
        showArchived,
        now,
        tickets,
        pinned: (session) =>
          openTabs.has(`session:${session.id}`) ||
          !!unread[`session:${session.id}`] ||
          permCount(session) > 0 ||
          (session.notes_waiting ?? 0) > 0,
      }),
    [
      projectItem.id,
      state.sessions,
      state.terminals,
      state.workstreams,
      text,
      mode,
      showArchived,
      now,
      tickets,
      openTabs,
      unread,
      permCount,
    ],
  );
  // A chat and the chats continued from it age together; order is by the chat's own creation.
  const group = (session: Session) => [
    session,
    ...(tree.children.get(session.id) ?? []).map((kid) => kid.session),
  ];
  const chats = useMemo(
    () =>
      view === "chats"
        ? [...tree.workstreams, tree.unsorted]
            .flatMap((wsBucket) => [
              ...wsBucket.sessions,
              ...wsBucket.tickets.flatMap((ticket) => ticket.sessions),
            ])
            .sort((first, second) => createdTime(second) - createdTime(first))
        : [],
    [view, tree],
  );
  const starred = useMemo(() => chats.filter((chat) => chat.starred), [chats]);
  const [active, stale] = useMemo(() => {
    const keep = (host: Session) =>
      group(host).some(
        (session) =>
          isLive(session) ||
          permCount(session) > 0 ||
          !!unread[`session:${session.id}`] ||
          openTabs.has(`session:${session.id}`) ||
          now - sessionTime(session) <= STALE_MS,
      );
    const rest = chats.filter((chat) => !chat.starred);
    return [rest.filter(keep), rest.filter((chat) => !keep(chat))];
  }, [chats, now, permCount, unread, openTabs]);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const attention = (ss: Session[]) =>
    ss
      .flatMap(group)
      .some(
        (session) =>
          !!unread[`session:${session.id}`] ||
          isLive(session) ||
          permCount(session) > 0 ||
          activeKey === `session:${session.id}`,
      );
  const isOpen = (textItem: string, attn = false) =>
    !!text || (textItem in collapsed ? !collapsed[textItem] : textItem.startsWith("p:") || attn);
  const pKey = `project:${projectItem.id}`;
  const projOpen = isOpen(`p:${projectItem.id}`);
  const live = state.sessions.filter(
    (session) => session.project_id === projectItem.id && !session.archived && isLive(session),
  ).length;
  const pending = state.sessions
    .filter((session) => session.project_id === projectItem.id)
    .reduce((total, session) => total + permCount(session), 0);
  if (text && !tree.total && !tree.terminals.length) return null;
  if (
    mode === "live" &&
    !text &&
    !tree.total &&
    !pending &&
    !tree.terminals.some((terminal) => terminal.status === "open")
  )
    return null;
  const unsortedOpen = isOpen(
    `u:${projectItem.id}`,
    attention([
      ...tree.unsorted.sessions,
      ...tree.unsorted.tickets.flatMap((ticket) => ticket.sessions),
    ]),
  );
  const termsOpen = isOpen(
    `term:${projectItem.id}`,
    tree.terminals.some((terminal) => activeKey === `term:${terminal.id}`),
  );

  const onDragStart = (event: React.DragEvent, session: Session) => {
    const ids = sel.ids.has(session.id) ? [...sel.ids] : [session.id];
    event.dataTransfer.setData(DRAG_SESSIONS, JSON.stringify({ project: session.project_id, ids }));
    event.dataTransfer.setData("application/x-sw-open", `session:${session.id}`);
    event.dataTransfer.setData("text/plain", session.title);
    event.dataTransfer.effectAllowed = "copyMove";
  };
  const dropProps = (wsId: string) => ({
    onDragOver: (event: React.DragEvent) => {
      if (event.dataTransfer.types.includes(DRAG_SESSIONS)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropOn(wsId);
      }
    },
    onDragLeave: () => setDropOn((text) => (text === wsId ? null : text)),
    onDrop: (event: React.DragEvent) => {
      setDropOn(null);
      try {
        const parseItem = JSON.parse(event.dataTransfer.getData(DRAG_SESSIONS));
        if (parseItem.project !== projectItem.id) return;
        event.preventDefault();
        const ids = (parseItem.ids as string[]).filter(
          (id) => (ctxItem.session(id)?.workstream_id ?? "") !== wsId,
        );
        if (ids.length) moveSessions(ctxItem, ids, wsId);
      } catch {}
    },
  });

  const sessionRow = (
    sessionItem: Session,
    depth: number,
    part?: number,
    nest = true,
    task = false,
  ) => {
    order.push(sessionItem.id);
    const key = `session:${sessionItem.id}`;
    const kids = nest ? (tree.children.get(sessionItem.id) ?? []) : [];
    const row = (
      <SessionRow
        key={sessionItem.id}
        session={sessionItem}
        depth={depth}
        part={part}
        task={task}
        active={activeKey === key}
        selected={sel.ids.has(sessionItem.id)}
        perms={permCount(sessionItem)}
        unread={!!unread[key]}
        now={now}
        waitLabel={pendingLabel(sessionItem, state.gpu)}
        onClick={onSessionClick}
        onMenu={onSessionMenu}
        onStar={(session) => star(ctxItem, [session.id], !session.starred)}
        onDragStart={onDragStart}
      />
    );
    if (!kids.length) return row;
    return (
      <div key={sessionItem.id}>
        {row}
        {kids.map((kid) => sessionRow(kid.session, depth + 1, kid.part, false, kid.task))}
      </div>
    );
  };

  const bucket = (wsBucket: WsBucket, depth: number) => (
    <>
      {wsBucket.tickets.map((tb) => {
        const tk = `t:${projectItem.id}:${wsBucket.id}:${tb.key}`;
        const open = isOpen(tk, attention(tb.sessions));
        const tkey = `ticket:${projectItem.id}:${tb.key}`;
        return (
          <div key={tb.key}>
            <Row
              gutter
              depth={depth}
              active={activeKey === tkey}
              onContextMenu={(event) =>
                menuAt(event, ticketMenu(ctxItem, projectItem.id, tb.key, wsBucket.id || undefined))
              }
            >
              <Chevron open={open} onClick={() => toggle(tk, open)} label={`Toggle ${tb.key}`} />
              <Slot>
                <IssueTypeIcon projectId={projectItem.id} issueKey={tb.key} />
              </Slot>
              <Link
                to={`/k/${encodeURIComponent(`${projectItem.id}:${tb.key}`)}`}
                className="flex min-w-0 flex-1 items-baseline gap-1.5"
                title={tb.ticket?.summary ?? tb.key}
              >
                <span className="shrink-0 font-mono text-xs text-ink-2">{tb.key}</span>
                <span className="truncate text-xs text-ink-3">{tb.ticket?.summary}</span>
              </Link>
              {!open && <Count count={tb.sessions.length} />}
            </Row>
            {open && tb.sessions.map((session) => sessionRow(session, depth + 1))}
          </div>
        );
      })}
      {wsBucket.sessions.map((session) => sessionRow(session, depth))}
    </>
  );

  const openTodos = state.todos.filter(
    (todo) => todo.project_id === projectItem.id && todo.status === "open",
  ).length;
  const activeTickets = state.work_tickets.filter(
    (ticket) => ticket.project_id === projectItem.id && ticket.column !== "done",
  ).length;
  const routines = state.routines.filter((routine) => routine.project_id === projectItem.id);
  const pageRow = (
    kind: "jira" | "slack" | "github" | "prboard" | "todos" | "tickets" | "routines",
    to: string,
    icon: ReactNode,
    label: string,
    extra?: ReactNode,
  ) => (
    <Row gutter depth={1} active={activeKey === `${kind}:${projectItem.id}`}>
      <Slot>{icon}</Slot>
      <Link
        to={to}
        onClick={() => ctxItem.openTab({ kind, id: projectItem.id })}
        className={
          "min-w-0 flex-1 self-stretch content-center truncate text-ink-2 " + "group-hover:text-ink"
        }
      >
        {label}
      </Link>
      {extra}
    </Row>
  );

  return (
    // Same small gap as under Overview, so project rows read as one compact list.
    <div className="mt-1" style={flat ? { marginLeft: rem(-14) } : undefined}>
      {!flat && (
        <Row
          gutter
          depth={0}
          active={activeKey === pKey}
          onContextMenu={(event) => menuAt(event, projectMenu(ctxItem, projectItem))}
          className="cursor-pointer"
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest("a,button")) {
              ctxItem.openTab({ kind: "project", id: projectItem.id });
              navigate(`/p/${projectItem.id}`);
            }
          }}
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData("application/x-sw-project", projectItem.id);
            event.dataTransfer.effectAllowed = "move";
          }}
        >
          <Chevron
            open={projOpen}
            onClick={() => toggle(`p:${projectItem.id}`, projOpen)}
            label={`Toggle ${projectItem.name}`}
          />
          <ProjectAvatar pick={projectItem} size="sm" />
          <Link
            to={`/p/${projectItem.id}`}
            draggable={false}
            onClick={() => ctxItem.openTab({ kind: "project", id: projectItem.id })}
            className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch"
          >
            <span className="min-w-0 truncate font-medium text-ink">{projectItem.name}</span>
            <OnlineDot
              online={node?.online}
              title={node ? `${node.hostname} ${node.online ? "online" : "offline"}` : "No node"}
            />
            <VpnDot node={node} />
            <NodeOutdated node={node} />
          </Link>
          <Count count={pending} tone="amber" title="Pending approvals" />
          {node?.features?.includes("slack") && (
            <Count
              count={ctxItem.slackCount(node.id)}
              tone="violet"
              title="Slack notifications (DMs and mentions)"
            />
          )}
          {live > 0 && (
            <span
              className={
                "w-4 shrink-0 text-right font-mono text-3xs text-ink-3 " +
                "group-focus-within:hidden group-hover:hidden max-[900px]:hidden"
              }
              title={`${live} live chats`}
            >
              {live}
            </span>
          )}
          <span
            className={
              "hover-reveal hidden shrink-0 items-center focus-within:flex group-hover:flex " +
              "max-[900px]:flex"
            }
          >
            <button
              title="New chat"
              className="icon-btn h-5 w-5"
              onClick={() => ctxItem.openNewChat({ projectId: projectItem.id })}
            >
              <Plus size={13} />
            </button>
            <button
              title="New terminal"
              className="icon-btn h-5 w-5 [@media(pointer:coarse)]:hidden"
              onClick={() => ctxItem.newTerminal(projectItem.id)}
            >
              <SquareTerminal size={12} />
            </button>
            <button
              aria-label="Project actions"
              className="icon-btn h-5 w-5"
              onClick={(event) => menuBelow(event.currentTarget, projectMenu(ctxItem, projectItem))}
            >
              <MoreHorizontal size={13} />
            </button>
          </span>
        </Row>
      )}
      {(projOpen || flat) && (
        <div className="relative">
          {node?.features?.includes("jira") &&
            !text &&
            pageRow("jira", `/j/${projectItem.id}`, <JiraIcon size={12} />, "Jira")}
          {node?.features?.includes("slack") &&
            !text &&
            pageRow(
              "slack",
              `/l/${projectItem.id}`,
              <SlackIcon size={12} />,
              "Slack",
              (() => {
                const slackBadge = node ? ctxItem.slackBadges[node.id] : undefined;
                const slackCountItem = ctxItem.slackCount(node?.id);
                if (slackBadge?.expired)
                  return (
                    <Unplug
                      size={13}
                      className="shrink-0 text-amber-400"
                      aria-label="Slack disconnected"
                    >
                      <title>Slack disconnected: login expired</title>
                    </Unplug>
                  );
                return slackCountItem > 0 ? (
                  <Count
                    count={slackCountItem}
                    tone="violet"
                    title={
                      slackBadge
                        ? `${slackBadge.dms} unread DMs · ${slackBadge.mentions} mentions`
                        : `${slackCountItem} new Slack notifications`
                    }
                  />
                ) : slackBadge?.unread ? (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-400"
                    title={`${slackBadge.unread} unread conversations`}
                  />
                ) : null;
              })(),
            )}
          {node?.features?.includes("github") &&
            !text &&
            pageRow(
              "github",
              `/g/${projectItem.id}`,
              <GitHubIcon size={12} className="text-ink-2" />,
              "GitHub",
            )}
          {node?.features?.includes("prboard") &&
            !text &&
            pageRow(
              "prboard",
              `/b/${projectItem.id}`,
              <GitPullRequest size={12} className="text-ink-2" />,
              "My PRs",
            )}

          {!text &&
            pageRow(
              "todos",
              `/o/${projectItem.id}`,
              <CheckSquare size={12} className="text-ink-2" />,
              "Todos",
              openTodos > 0 && (
                <span
                  className="shrink-0 font-mono text-3xs text-ink-3"
                  title={`${openTodos} open todo${openTodos > 1 ? "s" : ""}`}
                >
                  {openTodos}
                </span>
              ),
            )}
          {!text &&
            projectItem.name.toLowerCase() === "personal" &&
            pageRow(
              "tickets",
              `/x/${projectItem.id}`,
              <Kanban size={12} className="text-ink-2" />,
              "Tickets",
              activeTickets > 0 && (
                <span
                  className="shrink-0 font-mono text-3xs text-ink-3"
                  title={`${activeTickets} open ticket${activeTickets > 1 ? "s" : ""}`}
                >
                  {activeTickets}
                </span>
              ),
            )}
          {!text &&
            pageRow(
              "routines",
              `/u/${projectItem.id}`,
              <Repeat size={12} className="text-ink-2" />,
              "Routines",
              routines.length > 0 && (
                <span
                  className="shrink-0 font-mono text-3xs text-ink-3"
                  title={`${routines.length} routine${routines.length > 1 ? "s" : ""}`}
                >
                  {routines.length}
                </span>
              ),
            )}
          {!text && projectItem.name.toLowerCase() === "personal" && (
            // Investigations live on the Personal node only (yt-investigate).
            <Row gutter depth={1} active={pathname.startsWith("/research")}>
              <Slot>
                <Telescope size={12} className="text-ink-2" />
              </Slot>
              <Link
                to="/research"
                className="min-w-0 flex-1 self-stretch content-center truncate text-ink-2 group-hover:text-ink"
              >
                Research
              </Link>
            </Row>
          )}
          {!text && projectItem.name.toLowerCase() === "personal" && (
            <Row gutter depth={1} active={pathname.startsWith("/recipes")}>
              <Slot>
                <ChefHat size={12} className="text-ink-2" />
              </Slot>
              <Link
                to="/recipes"
                className="min-w-0 flex-1 self-stretch content-center truncate text-ink-2 group-hover:text-ink"
              >
                Recipes
              </Link>
            </Row>
          )}
          {!text && projectItem.name.toLowerCase() === "personal" && (
            <Row gutter depth={1} active={pathname.startsWith("/shopping")}>
              <Slot>
                <ShoppingCart size={12} className="text-ink-2" />
              </Slot>
              <Link
                to="/shopping"
                className="min-w-0 flex-1 self-stretch content-center truncate text-ink-2 group-hover:text-ink"
              >
                Shopping list
              </Link>
            </Row>
          )}
          {!text && projectItem.name.toLowerCase() === "personal" && (
            // Hub-wide: the local apps proxied at /portal/<name>.
            <Row gutter depth={1} active={pathname.startsWith("/portals")}>
              <Slot>
                <AppWindow size={12} className="text-ink-2" />
              </Slot>
              <Link
                to="/portals"
                className="min-w-0 flex-1 self-stretch content-center truncate text-ink-2 group-hover:text-ink"
              >
                Portals
              </Link>
            </Row>
          )}
          {view === "chats" &&
            (() => {
              const group = (
                text: string,
                open: boolean,
                icon: ReactNode,
                label: string,
                title: string,
                list: Session[],
              ) =>
                list.length > 0 && (
                  <div>
                    <Row gutter depth={1}>
                      {/* No arrow: the icon colour shows open (accent) or closed. */}
                      <Slot>{icon}</Slot>
                      <button
                        type="button"
                        className="flex min-h-0 min-w-0 flex-1 items-center self-stretch text-left text-ink-2"
                        title={title}
                        onClick={() => toggle(text, open)}
                      >
                        <span className="truncate">{label}</span>
                      </button>
                      <span className="shrink-0 font-mono text-3xs text-ink-4">{list.length}</span>
                    </Row>
                    {open && list.map((session) => sessionRow(session, 2))}
                  </div>
                );
              const starOpen = isOpen(`cstar:${projectItem.id}`, true);
              const activeOpen = isOpen(`ca:${projectItem.id}`, true),
                staleOpen = isOpen(`cs:${projectItem.id}`);
              return (
                <>
                  {group(
                    `cstar:${projectItem.id}`,
                    starOpen,
                    <Star
                      size={12}
                      className={starOpen ? "fill-amber-400 text-amber-400" : "text-ink-3"}
                    />,
                    "Starred",
                    "Kept to come back to",
                    starred,
                  )}
                  {group(
                    `ca:${projectItem.id}`,
                    activeOpen,
                    <MessagesSquare
                      size={12}
                      className={activeOpen ? "text-accent" : "text-ink-3"}
                    />,
                    "Active",
                    "Live, waiting or touched in the last 3 days",
                    active,
                  )}
                  {group(
                    `cs:${projectItem.id}`,
                    staleOpen,
                    <Clock size={12} className={staleOpen ? "text-accent" : "text-ink-3"} />,
                    "Stale",
                    "No activity for more than 3 days",
                    stale,
                  )}
                </>
              );
            })()}
          {view === "tree" &&
            tree.workstreams.map((workstream) => {
              const text = `ws:${workstream.id}`;
              const open = isOpen(
                text,
                attention([
                  ...workstream.sessions,
                  ...workstream.tickets.flatMap((ticket) => ticket.sessions),
                ]),
              );
              const wsItem = workstream.ws!;
              return (
                <div
                  key={workstream.id}
                  {...dropProps(workstream.id)}
                  className={cn(
                    "rounded-md",
                    dropOn === workstream.id && "bg-accent/10 ring-1 ring-accent/40",
                  )}
                >
                  <Row
                    gutter
                    depth={1}
                    active={activeKey === `workstream:${wsItem.id}`}
                    onContextMenu={(event) =>
                      menuAt(event, workstreamMenu(ctxItem, projectItem.id, wsItem))
                    }
                  >
                    <Chevron
                      open={open}
                      onClick={() => toggle(text, open)}
                      label={`Toggle ${wsItem.name}`}
                    />
                    <WorkstreamAvatar pick={wsItem} />
                    <Link to={`/w/${wsItem.id}`} className="min-w-0 flex-1 truncate text-ink">
                      {wsItem.name}
                    </Link>
                    <span className="shrink-0 font-mono text-3xs text-ink-4 group-hover:hidden">
                      {workstream.count || ""}
                    </span>
                    <button
                      title="New chat here"
                      className="icon-btn hover-reveal hidden h-5 w-5 group-hover:flex"
                      onClick={() =>
                        ctxItem.openNewChat({ projectId: projectItem.id, workstream_id: wsItem.id })
                      }
                    >
                      <Plus size={12} />
                    </button>
                    <button
                      aria-label="Workstream actions"
                      className="icon-btn hover-reveal hidden h-5 w-5 group-hover:flex"
                      onClick={(event) =>
                        menuBelow(
                          event.currentTarget,
                          workstreamMenu(ctxItem, projectItem.id, wsItem),
                        )
                      }
                    >
                      <MoreHorizontal size={13} />
                    </button>
                  </Row>
                  {open && bucket(workstream, 2)}
                  {open && !workstream.count && (
                    <div
                      className="py-0.5 text-2xs text-ink-4"
                      style={{ paddingLeft: rem(6 + 2 * 14 + 22) }}
                    >
                      {mode === "all" ? "No chats" : "No recent chats"}
                    </div>
                  )}
                </div>
              );
            })}
          {view === "chats"
            ? null
            : tree.flat
              ? bucket(tree.unsorted, 1)
              : tree.unsorted.count > 0 && (
                  <div
                    {...dropProps("")}
                    className={cn(
                      "rounded-md",
                      dropOn === "" && "bg-accent/10 ring-1 ring-accent/40",
                    )}
                  >
                    <Row
                      gutter
                      depth={1}
                      onContextMenu={(event) =>
                        menuAt(event, workstreamMenu(ctxItem, projectItem.id))
                      }
                    >
                      <Chevron
                        open={unsortedOpen}
                        onClick={() => toggle(`u:${projectItem.id}`, unsortedOpen)}
                        label="Toggle Unsorted"
                      />
                      <Slot>
                        <Inbox size={12} className="text-ink-3" />
                      </Slot>
                      <button
                        type="button"
                        className="min-w-0 flex-1 self-stretch truncate text-left text-ink-2"
                        onClick={() => toggle(`u:${projectItem.id}`, unsortedOpen)}
                      >
                        Unsorted
                      </button>
                      <span className="shrink-0 font-mono text-3xs text-ink-4">
                        {tree.unsorted.count}
                      </span>
                    </Row>
                    {unsortedOpen && bucket(tree.unsorted, 2)}
                  </div>
                )}
          {tree.terminals.length > 0 && (
            <>
              {(!tree.flat || view === "chats") && (
                <Row
                  gutter
                  depth={1}
                  onContextMenu={(event) =>
                    menuAt(event, [
                      {
                        label: "Delete exited terminals",
                        icon: Trash2,
                        disabled: !tree.terminals.some((terminal) => terminal.status !== "open"),
                        onSelect: () =>
                          deleteTerminals(
                            ctxItem,
                            tree.terminals.filter((terminal) => terminal.status !== "open"),
                          ),
                      },
                      {
                        label: "Delete all terminals",
                        icon: Trash2,
                        danger: true,
                        onSelect: () => deleteTerminals(ctxItem, tree.terminals),
                      },
                    ])
                  }
                >
                  <Chevron
                    open={termsOpen}
                    onClick={() => toggle(`term:${projectItem.id}`, termsOpen)}
                    label="Toggle terminals"
                  />
                  <Slot>
                    <SquareTerminal size={12} className="text-ink-3" />
                  </Slot>
                  <button
                    type="button"
                    className="min-w-0 flex-1 self-stretch truncate text-left text-ink-2"
                    onClick={() => toggle(`term:${projectItem.id}`, termsOpen)}
                  >
                    Terminals
                  </button>
                  <span className="shrink-0 font-mono text-3xs text-ink-4">
                    {tree.terminals.filter((terminal) => terminal.status === "open").length || ""}
                  </span>
                </Row>
              )}
              {((tree.flat && view === "tree") || termsOpen) &&
                tree.terminals.map((terminalItem) => (
                  <TerminalRow
                    key={terminalItem.id}
                    terminal={terminalItem}
                    depth={tree.flat && view === "tree" ? 1 : 2}
                    active={activeKey === `term:${terminalItem.id}`}
                    ctx={ctxItem}
                  />
                ))}
            </>
          )}
          {!text &&
            tree.total === 0 &&
            !tree.terminals.length &&
            (view === "chats" || tree.workstreams.length === 0) && (
              <div
                className="flex items-center gap-2 py-1 text-xs text-ink-4"
                style={{ paddingLeft: rem(6 + 14 + 22) }}
              >
                {mode === "live" ? "Nothing live" : "No chats yet"}
                <button
                  className="text-ink-2 hover:text-white"
                  onClick={() => ctxItem.openNewChat({ projectId: projectItem.id })}
                >
                  Start one
                </button>
              </div>
            )}
        </div>
      )}
    </div>
  );
}
