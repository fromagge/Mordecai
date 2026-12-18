import { Logo, Wordmark } from "@/components/ui/Logo";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as RMouseEvent,
} from "react";
import { Link, useLocation } from "react-router-dom";
import { useSingleProject } from "@/lib/singleProject";
import {
  Archive,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  X,
} from "lucide-react";
import { MOCK } from "@/api/client";
import type { Me, Session } from "@/types";
import { useLongPress } from "@/components/ui/longPress";
import { useMedia, uiScale } from "@/lib/media";
import { isLive, matchesFilter, type TreeMode } from "@/lib/tree";
import { cn, load, save } from "@/lib/util";
import { menuAt, menuBelow } from "@/components/ui/ContextMenu";
import { displayName } from "@/lib/me";
import { rem } from "@/lib/format/css";
import { DRAWER_QUERY, MIN_W, MAX_W, DEF_W, type RailView, type Sel } from "./railConstants";
import { Row, Slot } from "./RailRow";
import { ProjectTree } from "./ProjectTree";
import { FocusList } from "./FocusList";
import { useStore } from "@/store/storeContext";
import { bulkMenu, deleteSessions, sessionMenu } from "@/lib/actions/sessionActions";
import { projectMenu } from "@/lib/actions/projectActions";
import { Count } from "@/components/ui/status";
import { ProjectAvatar, UserAvatar } from "@/components/ui/avatars";
import { Segmented } from "@/components/ui/layout";

// The bell carries the emoji table; load it after the app is up.
const SlackInbox = lazy(() => import("@/features/slack/SlackInbox"));
export default function Rail({
  me,
  onLogout,
  onHelp,
  navOpen,
  onClose,
}: {
  me: Me | null;
  onLogout: () => void;
  onHelp: () => void;
  navOpen: boolean;
  onClose: () => void;
}) {
  const store = useStore();
  const { state, connected, setPaletteOpen, permCount, unread } = store;
  const { pathname } = useLocation();
  const drawer = useMedia(DRAWER_QUERY);
  const longPress = useLongPress<HTMLElement>();
  const [width, setWidth] = useState(() => load("sw.railW2", DEF_W));
  const [miniPref, setMini] = useState(() => load("sw.railMini", false));
  const mini = miniPref && !drawer;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() =>
    load("sw.tree2", load<Record<string, boolean>>("sw.tree", {})),
  );
  const [mode, setModeState] = useState<TreeMode>(() => load("sw.treeMode", "recent"));
  const [view, setViewState] = useState<RailView>(() => load("sw.railView", "chats"));
  const [showArchived, setShowArchived] = useState(() => load("sw.showArchivedAll", false));
  const [order, setOrder] = useState<string[]>(() => load("sw.projOrder", []));
  const [filter, setFilter] = useState("");
  const [sel, setSel] = useState<Sel>({ ids: new Set() });
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const setIntervalItem = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(setIntervalItem);
  }, []);
  const trimItem = filter.trim();
  const needs = new Set([
    ...state.sessions.filter((session) => permCount(session) > 0).map((session) => session.id),
    ...state.sessions
      .filter((session) => !session.archived && unread[`session:${session.id}`])
      .map((session) => session.id),
  ]).size;
  const toggle = useCallback(
    (text: string, open: boolean) =>
      setCollapsed((record) => {
        const data = { ...record, [text]: open };
        save("sw.tree2", data);
        return data;
      }),
    [],
  );
  const setMode = (kind: TreeMode) => {
    setModeState(kind);
    save("sw.treeMode", kind);
  };
  const setView = (kind: RailView) => {
    setViewState(kind);
    save("sw.railView", kind);
  };
  const setMiniP = (flag: boolean) => {
    setMini(flag);
    save("sw.railMini", flag);
  };
  const projects = useMemo(() => {
    const rank = new Map(order.map((text, i) => [text, i]));
    return [...state.projects].sort(
      (first, second) => (rank.get(first.id) ?? 1e9) - (rank.get(second.id) ?? 1e9),
    );
  }, [state.projects, order]);
  // Settings > Sidebar can pin one project; the rail then shows its tabs without the header.
  // If that project is gone the normal view comes back.
  const singleId = useSingleProject();
  const single = projects.find((project) => project.id === singleId);
  const shown = single ? [single] : projects;
  const visibleOrder: string[] = [];
  const orderRef = useRef<string[]>([]);
  useEffect(() => {
    orderRef.current = visibleOrder;
  });

  useEffect(() => {
    if (!sel.ids.size) return;
    const callback = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSel({ ids: new Set() });
      const el = document.activeElement as HTMLElement | null;
      const typing =
        !!el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.isContentEditable ||
          !!el.closest(".xterm"));
      if (event.key === "Delete" && !typing && sel.ids.size > 0) {
        event.preventDefault();
        event.stopPropagation();
        deleteSessions(store, [...sel.ids]).then(() => setSel({ ids: new Set() }));
      }
    };
    window.addEventListener("keydown", callback);
    return () => window.removeEventListener("keydown", callback);
  }, [sel, store]);

  const onSessionClick = useCallback((event: RMouseEvent, session: Session) => {
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      setSel((sel) => {
        const ids = new Set(sel.ids);
        if (ids.has(session.id)) ids.delete(session.id);
        else ids.add(session.id);
        return { ids, anchor: session.id };
      });
      return;
    }
    if (event.shiftKey) {
      event.preventDefault();
      setSel((sel) => {
        const ord = orderRef.current;
        const indexOfItem = ord.indexOf(sel.anchor ?? session.id),
          currentIndexOf = ord.indexOf(session.id);
        if (indexOfItem < 0 || currentIndexOf < 0)
          return { ids: new Set([session.id]), anchor: session.id };
        const [lo, hi] =
          indexOfItem < currentIndexOf
            ? [indexOfItem, currentIndexOf]
            : [currentIndexOf, indexOfItem];
        return { ids: new Set(ord.slice(lo, hi + 1)), anchor: sel.anchor };
      });
      return;
    }
    setSel({ ids: new Set(), anchor: session.id });
  }, []);
  const onSessionMenu = useCallback(
    (event: RMouseEvent, session: Session) => {
      if (sel.ids.size > 1 && sel.ids.has(session.id)) menuAt(event, bulkMenu(store, [...sel.ids]));
      else {
        if (sel.ids.size) setSel({ ids: new Set() });
        menuAt(event, sessionMenu(store, session));
      }
    },
    [store, sel.ids],
  );

  const clampW = (count: number) => Math.min(MAX_W, Math.max(MIN_W, count));
  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const x0 = event.clientX,
      w0 = width,
      uiScaleItem = uiScale();
    const at = (ev: MouseEvent) => clampW(w0 + (ev.clientX - x0) / uiScaleItem);
    const move = (ev: MouseEvent) => setWidth(at(ev));
    const up = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      save("sw.railW2", at(ev));
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const connDot = connected ? null : (
    <span
      title="Reconnecting…"
      className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-err"
    />
  );

  const footer = (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1 border-t border-line px-2 py-2",
        mini && "flex-col",
      )}
    >
      {!mini && (
        <Link
          to="/settings#profile"
          title="Edit your profile"
          aria-label="Edit your profile"
          className={
            "flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-0.5 " +
            "transition-colors hover:bg-white/[0.04]"
          }
        >
          <UserAvatar me={me} size={24} />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-xs text-ink">
              {displayName(me, MOCK ? "Mock user" : "Signed in")}
            </div>
            <div className="truncate text-3xs text-ink-3">
              {MOCK ? "Mock mode" : me?.method === "oidc" ? "Authentik" : (me?.method ?? "")}
            </div>
          </div>
        </Link>
      )}
      <Link
        to="/settings"
        aria-label="Settings"
        title="Settings"
        className={cn(
          "icon-btn h-7 w-7",
          (pathname.startsWith("/settings") || pathname.startsWith("/toolbox")) &&
            "bg-white/[0.08] text-white",
        )}
      >
        <Settings size={14} />
        <span className="sr-only">Settings</span>
      </Link>
      {!mini && !drawer && (
        <button title="Keyboard shortcuts (?)" onClick={onHelp} className="icon-btn h-7 w-7">
          <HelpCircle size={14} />
        </button>
      )}
      {!mini && !MOCK && (
        <button
          title="Log out"
          aria-label="Log out"
          onClick={onLogout}
          className="icon-btn h-7 w-7"
        >
          <LogOut size={14} />
        </button>
      )}
    </div>
  );

  if (mini) {
    return (
      <aside
        className={"flex w-[3.25rem] shrink-0 flex-col items-center border-r border-line bg-panel"}
      >
        <div className="relative flex h-11 items-center">
          <Logo size={22} motion="hover" />
          {connDot && (
            <span className="absolute -right-0.5 top-2.5 rounded-full ring-2 ring-panel">
              {connDot}
            </span>
          )}
        </div>
        <button
          title="Expand sidebar"
          className="icon-btn mb-2 h-8 w-8"
          onClick={() => setMiniP(false)}
        >
          <PanelLeftOpen size={15} />
        </button>
        <button
          title="Search (Ctrl K)"
          className="icon-btn mb-1 h-8 w-8"
          onClick={() => setPaletteOpen(true)}
        >
          <Search size={15} />
        </button>
        <nav
          ref={longPress}
          className={
            "flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto " +
            "py-2 scrollbar-none"
          }
        >
          <Link
            to="/"
            title="Overview"
            className={cn(
              "icon-btn relative h-8 w-8",
              pathname === "/" && "bg-white/[0.08] text-white",
            )}
          >
            <LayoutDashboard size={15} />
            {needs > 0 && (
              <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-warn" />
            )}
          </Link>
          <div className="my-0.5 h-px w-6 bg-white/[0.06]" />
          {projects.map((project) => {
            const live = state.sessions.filter(
              (session) =>
                session.project_id === project.id && !session.archived && isLive(session),
            ).length;
            const pending = state.sessions
              .filter((session) => session.project_id === project.id)
              .reduce((total, session) => total + permCount(session), 0);
            return (
              <button
                key={project.id}
                title={`${project.name}${live ? ` · ${live} live` : ""}`}
                onClick={() => {
                  setMiniP(false);
                  if (collapsed[`p:${project.id}`]) toggle(`p:${project.id}`, false);
                }}
                onContextMenu={(event) => menuAt(event, projectMenu(store, project))}
                className={cn(
                  "relative rounded-lg ring-1 ring-white/10 transition-transform hover:scale-105",
                  store.currentProject === project.id && "ring-2 ring-accent/70",
                )}
              >
                <ProjectAvatar pick={project} size="lg" className="!h-8 !w-8 !text-sm" />
                {pending > 0 ? (
                  <span
                    className={
                      "absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-warn " +
                      "ring-2 ring-panel"
                    }
                    title={`${pending} waiting`}
                  />
                ) : (
                  live > 0 && (
                    <span
                      className={
                        "absolute -bottom-1 -right-1 flex h-3.5 min-w-[0.875rem] " +
                        "items-center justify-center rounded-full bg-raised px-0.5 " +
                        "font-mono text-3xs text-ok ring-1 ring-zinc-700"
                      }
                    >
                      {live}
                    </span>
                  )
                )}
              </button>
            );
          })}
        </nav>
        {footer}
      </aside>
    );
  }

  return (
    <aside
      style={drawer ? undefined : { width: rem(width) }}
      aria-label="Sidebar"
      className={cn(
        "flex shrink-0 flex-col border-r border-line bg-panel",
        !drawer && "relative",
        drawer &&
          "rail-drawer fixed inset-y-0 left-0 z-40 w-full sm:w-[min(20rem,88vw)] pb-safe pl-safe " +
            "pt-safe shadow-2xl transition-[transform,visibility] duration-[260ms] " +
            "ease-[cubic-bezier(0.22,1,0.36,1)]",
        drawer && !navOpen && "invisible -translate-x-full",
      )}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 px-3">
        <Link
          to="/"
          title="Overview"
          className="rounded-md outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
        >
          <Wordmark size={30} />
        </Link>
        {connDot}
        <div className="flex-1" />
        {MOCK && <span className="pill pill-warn h-[1.125rem]">Mock</span>}
        {store.state.nodes.some((node) => node.features?.includes("slack")) && (
          <Suspense fallback={null}>
            <SlackInbox />
          </Suspense>
        )}
        {drawer ? (
          <button aria-label="Close sidebar" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        ) : (
          <button title="Collapse sidebar" className="icon-btn" onClick={() => setMiniP(true)}>
            <PanelLeftClose size={14} />
          </button>
        )}
      </div>
      <div className="space-y-1.5 px-2 pb-2">
        <div className="flex items-center gap-1.5">
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter chats…"
            aria-label="Filter chats by title, ticket or summary"
            onKeyDown={(event) => {
              if (event.key === "Escape") setFilter("");
            }}
            className={
              "h-7 min-w-0 flex-1 rounded-md border border-line bg-black/20 px-2 " +
              "text-xs outline-none transition-colors placeholder:text-ink-4 " +
              "focus:border-accent/50 [@media(pointer:coarse)]:h-10"
            }
          />
          <button
            title={showArchived ? "Hide archived chats" : "Show archived chats"}
            aria-pressed={showArchived}
            className={cn(
              "icon-btn h-7 w-7 border border-line [@media(pointer:coarse)]:h-10 " +
                "[@media(pointer:coarse)]:w-10",
              showArchived && "border-accent/40 bg-accent/10 text-accent",
            )}
            onClick={() => {
              setShowArchived(!showArchived);
              save("sw.showArchivedAll", !showArchived);
            }}
          >
            <Archive size={13} />
          </button>
        </div>
        <div className="flex items-center justify-between">
          {view === "focus" ? (
            <button
              type="button"
              title="Quick chat"
              aria-label="Quick chat"
              onClick={() => store.openNewChat({ projectId: "quick" })}
              className={
                "flex h-7 items-center gap-1 rounded-md border border-line bg-black/20 px-2 " +
                "text-xs text-ink-2 hover:text-ink [@media(pointer:coarse)]:h-10 " +
                "[@media(pointer:coarse)]:px-3"
              }
            >
              <Plus size={14} />
              Quick chat
            </button>
          ) : (
            <Segmented
              label="Which chats to show"
              size="xs"
              value={mode}
              onChange={setMode}
              options={[
                { value: "live", label: "Live", title: "Running, idle and waiting chats" },
                { value: "recent", label: "Recent", title: "Live + last 7 days" },
                { value: "all", label: "All", title: "Everything" },
              ]}
            />
          )}
          {sel.ids.size > 0 && (
            <button
              className={
                "flex items-center gap-1 rounded px-1.5 text-2xs text-accent " +
                "hover:bg-accent/10"
              }
              onClick={(event) => menuBelow(event.currentTarget, bulkMenu(store, [...sel.ids]))}
            >
              {sel.ids.size} selected <MoreHorizontal size={12} />
            </button>
          )}
          <Segmented
            label="View"
            size="xs"
            value={view}
            onChange={setView}
            options={[
              { value: "chats", label: "Chats", title: "Chats per project, newest first" },
              { value: "tree", label: "Tree", title: "Grouped by workstream and ticket" },
              { value: "focus", label: "Focus", title: "Only live chats, by project" },
            ]}
          />
        </div>
      </div>
      <nav
        ref={longPress}
        style={{ zoom: drawer ? 1.2 : 1.1 }}
        className="rail-nav min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-3"
        aria-label="Projects and chats"
      >
        {view !== "focus" && (
          <Row depth={0} active={pathname === "/"} className="mb-1">
            <Slot>
              <LayoutDashboard size={13} className="text-ink-3" />
            </Slot>
            <Link to="/" className="min-w-0 flex-1 truncate font-medium">
              Overview
            </Link>
            <Count count={needs} tone="amber" title={`${needs} need${needs > 1 ? "" : "s"} you`} />
            <span className="kbd group-hover:hidden [@media(pointer:coarse)]:hidden">Alt 0</span>
          </Row>
        )}
        {view === "focus" && (
          <FocusList
            projects={shown}
            sel={sel}
            now={now}
            onSessionClick={onSessionClick}
            onSessionMenu={onSessionMenu}
            order={visibleOrder}
          />
        )}
        {(view === "focus" ? [] : shown).map((projectItem, i) => (
          <div
            key={projectItem.id}
            draggable={false}
            data-project={projectItem.id}
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes("application/x-sw-project"))
                event.preventDefault();
            }}
            onDrop={(event) => {
              const from = event.dataTransfer.getData("application/x-sw-project");
              if (!from || from === projectItem.id) return;
              const ids = projects.map((project) => project.id).filter((text) => text !== from);
              ids.splice(
                i > projects.findIndex((project) => project.id === from)
                  ? ids.indexOf(projectItem.id) + 1
                  : ids.indexOf(projectItem.id),
                0,
                from,
              );
              setOrder(ids);
              save("sw.projOrder", ids);
            }}
          >
            <ProjectTree
              project={projectItem}
              ctx={store}
              text={trimItem}
              mode={mode}
              view={view}
              showArchived={showArchived}
              collapsed={collapsed}
              toggle={toggle}
              sel={sel}
              onSessionClick={onSessionClick}
              onSessionMenu={onSessionMenu}
              now={now}
              order={visibleOrder}
              flat={!!single}
            />
          </div>
        ))}
        {mode === "live" &&
          !trimItem &&
          !state.sessions.some(
            (session) => !session.archived && (isLive(session) || permCount(session) > 0),
          ) &&
          !state.terminals.some((terminal) => terminal.status === "open") && (
            <div className="px-3 py-6 text-center text-xs text-ink-4">Nothing live right now</div>
          )}
        {store.loaded && !state.projects.length && (
          <div
            className={
              "mx-2 mt-4 rounded-lg border border-dashed border-white/10 p-3 text-center " +
              "text-xs text-ink-3"
            }
          >
            No projects yet.{" "}
            <Link to="/settings" className="text-ink-2 underline-offset-2 hover:underline">
              Create one
            </Link>
          </div>
        )}
        {trimItem &&
          !state.sessions.some(
            (session) =>
              (showArchived || !session.archived) &&
              matchesFilter(session, trimItem, store.ticketsOf(session.project_id)),
          ) &&
          !state.terminals.some((terminal) =>
            terminal.title.toLowerCase().includes(trimItem.toLowerCase()),
          ) && (
            <div className="px-3 py-4 text-center text-xs text-ink-4">
              No chats match “{trimItem}”.
            </div>
          )}
      </nav>
      {footer}
      {!drawer && (
        <div
          onMouseDown={startResize}
          onDoubleClick={() => {
            setWidth(DEF_W);
            save("sw.railW2", DEF_W);
          }}
          className={
            "absolute inset-y-0 -right-[3px] z-10 w-[0.375rem] cursor-col-resize " +
            "transition-colors hover:bg-accent/40"
          }
          title="Drag to resize"
        />
      )}
    </aside>
  );
}
