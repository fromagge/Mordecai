import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "@/api/client";
import type {
  AppState,
  BoardNote,
  Job,
  Knowledge,
  Session,
  SlackBadge,
  SlackInboxItem,
  SlackNote,
  Terminal,
  Ticket,
} from "@/types/index";
import {
  allTabs,
  closeIn,
  emptyLayout,
  findTab,
  openIn,
  parseLayout,
  removeEverywhere,
  replaceTab,
  tabFromPath,
  tabKey,
  tabPath,
  type Layout,
  type TabRef,
} from "@/lib/layout";
import { pendingCount, upsertById } from "@/lib/merge";
import { keyedStore } from "@/lib/sessionCaches";
import * as eventStore from "@/lib/eventStore";
import { MOBILE_QUERY } from "@/lib/media";
import { getNetSpeed, whenDecided } from "@/lib/netSpeed";
import { load, rid, save } from "@/lib/util";
import { openSlackAt, slackNoteTitle } from "@/features/slack/slackNotes";
import { pushHere } from "@/lib/push";
import { setBadge } from "@/lib/pwa";
import {
  empty,
  noCache,
  defaultPanel,
  BASE_TITLE,
  MAX_LIGHT,
  PAGE,
  SLOW_HIST,
  SLOW_PAGE,
  emptyTickets,
  StoreCtx,
  CachesCtx,
} from "@/store/storeContext";
import {
  type NewChatPreset,
  type SessionMeta,
  type SessionCache,
  type PanelState,
  type TerminalOpts,
  type Ctx,
} from "@/types/store";
import { keepSnapshot, SNAPSHOT_KEY } from "@/store/snapshot";
import { userImages, userText } from "@/features/chat/userMessages";
import { type AttachedFile } from "@/types/trace";
import { getHub } from "@/api/wsHub";
import { agentLabel } from "@/lib/format/agent";

export { tabKey, tabPath, type TabRef } from "@/lib/layout";
export function StoreProvider({
  children,
  onUnauth,
}: {
  children: ReactNode;
  onUnauth: () => void;
}) {
  const [state, setState] = useState<AppState>(empty);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  loadedRef.current = loaded;
  const [connected, setConnected] = useState(true);
  const [layout, setLayout] = useState<Layout>(() =>
    parseLayout(load("sw.layout", null), load("sw.tabs", null)),
  );
  const [sideShells, setSideShells] = useState<Record<string, string>>(() =>
    load("sw.sideShells", {}),
  );
  const sideShellsRef = useRef(sideShells);
  useEffect(() => save("sw.sideShells", sideShells), [sideShells]);
  const [drafts, setDrafts] = useState<Record<string, NewChatPreset>>(() => load("sw.drafts", {}));
  useEffect(() => save("sw.drafts", drafts), [drafts]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [perms, setPerms] = useState<Record<string, string[]>>({});
  const [slackBadges, setSlackBadges] = useState<Record<string, SlackBadge>>({});
  const [slackLive, setSlackLive] = useState<Record<string, boolean>>({});
  const [slackInbox, setSlackInbox] = useState<SlackInboxItem[]>([]);
  const readLocally = useCallback(
    (ids: Set<number>) =>
      setSlackInbox((list) =>
        list.map((slackInboxItem) =>
          ids.has(slackInboxItem.id) && !slackInboxItem.read
            ? { ...slackInboxItem, read: true }
            : slackInboxItem,
        ),
      ),
    [],
  );
  const markSlackRead = useCallback(
    async (value: { ids: number[] } | { all: true; node_id?: string }) => {
      const hit = (slackInboxItem: SlackInboxItem) =>
        "ids" in value
          ? value.ids.includes(slackInboxItem.id)
          : !value.node_id || slackInboxItem.node_id === value.node_id;
      setSlackInbox((list) =>
        list.map((slackInboxItem) =>
          hit(slackInboxItem) && !slackInboxItem.read
            ? { ...slackInboxItem, read: true }
            : slackInboxItem,
        ),
      );
      await api.readSlackNotes(value);
    },
    [],
  );
  const [viewedSeq, setViewedSeq] = useState<Record<string, number>>(() =>
    load("sw.viewedSeq", {}),
  );
  const [localUnread, setUnread] = useState<Record<string, true>>(() => load("sw.unread", {}));
  const [meta, setMeta] = useState<Record<string, SessionMeta>>(() => load("sw.meta", {}));
  const [cacheStore] = useState(() => keyedStore<SessionCache>(noCache));
  const [panel, setPanelState] = useState<PanelState>(() => ({
    ...defaultPanel,
    ...load<Partial<PanelState>>("sw.panel", {}),
  }));
  const [ctxOpen, setCtxOpenState] = useState<boolean>(() => load("sw.ctxPanel", true));
  const [knowledge, setKnowledge] = useState<Record<string, Knowledge | undefined>>({});
  const [jobs, setJobs] = useState<Job[]>([]);
  const [boardVersion, setBoardVersion] = useState(0);
  const [lastNote, setLastNote] = useState<BoardNote>();

  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  const routeTab = tabFromPath(pathname);
  const activeKey = routeTab ? tabKey(routeTab) : undefined;
  const activeRef = useRef(activeKey);
  activeRef.current = activeKey;
  const activePathRef = useRef<string>();
  activePathRef.current = routeTab ? tabPath(routeTab) : undefined;
  const sessionsRef = useRef<Session[]>([]);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const tabs = useMemo(() => {
    const seen = new Set<string>();
    return allTabs(layout).filter((allTab) => {
      const tabKeyItem = tabKey(allTab);
      if (seen.has(tabKeyItem)) return false;
      seen.add(tabKeyItem);
      return true;
    });
  }, [layout]);
  const visibleRef = useRef<Set<string>>(new Set());
  visibleRef.current = new Set([
    ...(activeKey ? [activeKey] : []),
    ...layout.groups
      .filter((_, i) => i !== layout.focus)
      .map((group) => group.active)
      .filter((text): text is string => !!text),
  ]);

  const layoutsRef = useRef<Record<string, Layout>>(
    Object.fromEntries(
      Object.entries(load<Record<string, unknown>>("sw.layouts", {}) ?? {}).map(([id, saved]) => [
        id,
        parseLayout(saved),
      ]),
    ),
  );
  const curProjRef = useRef<string | undefined>(
    load<string | undefined>("sw.curProject", undefined) || undefined,
  );
  const [currentProject, setCurrentProject] = useState<string | undefined>(curProjRef.current);
  const projectOf = (tabRef?: TabRef): string | undefined => {
    const st = stateRef.current;
    if (!tabRef || !st) return undefined;
    switch (tabRef.kind) {
      case "project":
      case "jira":
      case "memory":
      case "slack":
      case "github":
      case "prboard":
      case "todos":
      case "tickets":
      case "routines":
      case "new":
        return tabRef.id;
      case "session":
        return st.sessions.find((session) => session.id === tabRef.id)?.project_id;
      case "term":
        return st.terminals.find((terminal) => terminal.id === tabRef.id)?.project_id;
      case "workstream":
        return st.workstreams.find((workstream) => workstream.id === tabRef.id)?.project_id;
      case "pr":
      case "ticket":
        return tabRef.id.split(":")[0];
    }
  };
  const switchProject = (pid?: string) => {
    if (!pid || pid === curProjRef.current) return;
    if (curProjRef.current) layoutsRef.current[curProjRef.current] = layoutRef.current;
    const first = curProjRef.current === undefined;
    curProjRef.current = pid;
    setCurrentProject(pid);
    save("sw.curProject", pid);
    const next = first
      ? (layoutsRef.current[pid] ?? layoutRef.current)
      : (layoutsRef.current[pid] ?? emptyLayout());
    layoutRef.current = next;
    setLayout(next);
  };
  useEffect(() => {
    save("sw.layout", layout);
    if (curProjRef.current) {
      layoutsRef.current[curProjRef.current] = layout;
      save("sw.layouts", layoutsRef.current);
    }
  }, [layout]);
  useEffect(() => save("sw.unread", localUnread), [localUnread]);
  useEffect(() => save("sw.meta", meta), [meta]);
  useEffect(() => save("sw.panel", panel), [panel]);
  const setPanel = useCallback(
    (callback: (panelState: PanelState) => PanelState) => setPanelState(callback),
    [],
  );
  const setCtxOpen = useCallback((flag: boolean) => {
    setCtxOpenState(flag);
    save("sw.ctxPanel", flag);
  }, []);
  const patchMeta = useCallback(
    (sid: string, callback: (sessionMeta: SessionMeta) => SessionMeta) => {
      setMeta((record) => {
        const cur = record[sid] ?? {};
        const next = callback(cur);
        return next === cur ? record : { ...record, [sid]: next };
      });
    },
    [],
  );

  const commitLayout = useCallback(
    (next: Layout) => {
      layoutRef.current = next;
      setLayout(next);
      if (!activeRef.current) return;
      const groupsItem = next.groups[next.focus];
      const tabRef = groupsItem?.tabs.find((tab) => tabKey(tab) === groupsItem.active);
      const path = tabRef ? tabPath(tabRef) : "/";
      if (path !== activePathRef.current) navigate(path);
    },
    [navigate],
  );
  const updateLayout = useCallback(
    (callback: (layout: Layout) => Layout) => commitLayout(callback(layoutRef.current)),
    [commitLayout],
  );

  useEffect(() => {
    if (!routeTab) return;
    if (pathname.startsWith("/m/"))
      navigate(`${tabPath(routeTab)}${search}${hash}`, { replace: true });
    const pid = projectOf(routeTab);
    if (!pid && !loaded) return;
    switchProject(pid);
    const currentItem = layoutRef.current;
    const key = tabKey(routeTab);
    const tab = findTab(currentItem, key);
    if (
      tab >= 0 &&
      currentItem.focus === tab &&
      currentItem.groups[tab].active === key &&
      currentItem.groups[tab].tabs.find((tab) => tabKey(tab) === key)?.section === routeTab.section
    )
      return;
    const next = openIn(currentItem, routeTab, tab >= 0 ? tab : currentItem.focus);
    layoutRef.current = next;
    setLayout(next);
  }, [activeKey, pathname, loaded]);

  const openTab = useCallback(
    (tabRef: TabRef, opts?: { side?: boolean; group?: number }) => {
      switchProject(projectOf(tabRef));
      const currentItem = layoutRef.current;
      const key = tabKey(tabRef);
      const existing = findTab(currentItem, key);
      const count =
        opts?.group ??
        (opts?.side
          ? currentItem.groups.length > 1
            ? 1 - currentItem.focus
            : 1
          : existing >= 0
            ? existing
            : currentItem.focus);
      const next = openIn(currentItem, tabRef, count);
      layoutRef.current = next;
      setLayout(next);
      navigate(tabPath(tabRef));
    },
    [navigate],
  );

  const openNewChat = useCallback(
    (newChatPreset: NewChatPreset | null) => {
      if (!newChatPreset) return;
      setDrafts((record) => ({ ...record, [newChatPreset.projectId]: newChatPreset }));
      openTab({ kind: "new", id: newChatPreset.projectId });
    },
    [openTab],
  );
  const setNewChat = useCallback(
    (id: string | null) => {
      if (id) openNewChat({ projectId: id });
    },
    [openNewChat],
  );
  const startChatWith = useCallback(
    (id: string, prompt: string) => openNewChat({ projectId: id, prompt }),
    [openNewChat],
  );

  const closeTermRef = useRef<(id: string) => void>(() => {});
  const closeTab = useCallback(
    (tabRef: TabRef, group?: number) => {
      if (tabRef.kind === "term") {
        const term = stateRef.current?.terminals.find((terminal) => terminal.id === tabRef.id);
        if (term && term.status === "open") {
          closeTermRef.current(tabRef.id);
          return;
        }
      }
      if (tabRef.kind === "new")
        setDrafts((record) => {
          if (!(tabRef.id in record)) return record;
          const data = { ...record };
          delete data[tabRef.id];
          return data;
        });
      const currentItem = layoutRef.current;
      const count = group ?? findTab(currentItem, tabKey(tabRef));
      if (count < 0) return;
      commitLayout(closeIn(currentItem, tabKey(tabRef), count));
    },
    [commitLayout],
  );

  const closeDraft = useCallback(
    (pid: string) => {
      setDrafts((record) => {
        if (!(pid in record)) return record;
        const data = { ...record };
        delete data[pid];
        return data;
      });
      const key = `new:${pid}`;
      const currentItem = layoutRef.current;
      if (findTab(currentItem, key) >= 0) commitLayout(removeEverywhere(currentItem, [key]));
    },
    [commitLayout],
  );
  const draftStarted = useCallback(
    (pid: string, sid: string) => {
      setDrafts((record) => {
        if (!(pid in record)) return record;
        const data = { ...record };
        delete data[pid];
        return data;
      });
      const to: TabRef = { kind: "session", id: sid };
      const next = replaceTab(layoutRef.current, `new:${pid}`, to);
      layoutRef.current = next;
      setLayout(next);
      navigate(tabPath(to));
    },
    [navigate],
  );

  const focusGroup = useCallback(
    (count: number) => {
      const currentItem = layoutRef.current;
      if (!currentItem.groups[count]) return;
      if (currentItem.focus !== count) {
        const next = { ...currentItem, focus: count };
        layoutRef.current = next;
        setLayout(next);
      }
      const activeItem = currentItem.groups[count].active;
      const tabRef = currentItem.groups[count].tabs.find((tab) => tabKey(tab) === activeItem);
      if (tabRef) navigate(tabPath(tabRef));
    },
    [navigate],
  );

  const cycleTab = useCallback(
    (dir: 1 | -1) => {
      const currentItem = layoutRef.current;
      const groupsItem = currentItem.groups[currentItem.focus];
      if (!groupsItem?.tabs.length) return;
      const i = groupsItem.tabs.findIndex((tab) => tabKey(tab) === activeRef.current);
      navigate(
        tabPath(groupsItem.tabs[(i + dir + groupsItem.tabs.length * 2) % groupsItem.tabs.length]),
      );
    },
    [navigate],
  );

  const noteTransition = useCallback(
    (session: Session, was: string | undefined) => {
      const nowItem = Date.now();
      if (session.status === "running" && was !== "running")
        patchMeta(session.id, (sessionMeta) =>
          sessionMeta.since && was === undefined ? sessionMeta : { ...sessionMeta, since: nowItem },
        );
      else if (session.status !== "running" && was === "running") {
        patchMeta(session.id, (sessionMeta) => ({ ...sessionMeta, at: nowItem, since: undefined }));
        const key = `session:${session.id}`;
        if (session.status === "idle" && !(visibleRef.current.has(key) && !document.hidden))
          setUnread((record) => (record[key] ? record : { ...record, [key]: true }));
      }
    },
    [patchMeta],
  );

  const refresh = useCallback(async () => {
    try {
      const stateItem = await api.state();
      const prev = new Map(sessionsRef.current.map((session) => [session.id, session.status]));
      for (const session of stateItem.sessions ?? []) noteTransition(session, prev.get(session.id));
      const next = {
        projects: stateItem.projects ?? [],
        nodes: stateItem.nodes ?? [],
        sessions: stateItem.sessions ?? [],
        terminals: stateItem.terminals ?? [],
        workstreams: stateItem.workstreams ?? [],
        todos: stateItem.todos ?? [],
        work_tickets: stateItem.work_tickets ?? [],
        routines: stateItem.routines ?? [],
        transcribe_enabled: stateItem.transcribe_enabled ?? true,
        ai_health: stateItem.ai_health ?? [],
        gpu: stateItem.gpu,
      };
      setState(next);
      setLoaded(true);
      keepSnapshot(next);
    } catch (error: any) {
      if (error?.status === 401) {
        onUnauth();
        return;
      }
      // The hub can't be reached: show what was there last time until it can.
      const last = load<AppState | null>(SNAPSHOT_KEY, null);
      if (last && !loadedRef.current) {
        setState({ ...last, nodes: last.nodes.map((node) => ({ ...node, online: false })) });
        setLoaded(true);
      }
    }
  }, [onUnauth, noteTransition]);

  const loadKnowledge = useCallback(async (pid: string) => {
    try {
      const knowledgeItem = await api.knowledge(pid);
      setKnowledge((record) => ({ ...record, [pid]: knowledgeItem }));
    } catch {
      setKnowledge((record) =>
        record[pid]
          ? record
          : { ...record, [pid]: { workstreams: [], tickets: [], unsorted_count: 0 } },
      );
    }
  }, []);
  const knowledgeTimers = useRef<Record<string, number>>({});
  const reloadKnowledgeSoon = useCallback(
    (pid: string) => {
      window.clearTimeout(knowledgeTimers.current[pid]);
      knowledgeTimers.current[pid] = window.setTimeout(() => loadKnowledge(pid), 800);
    },
    [loadKnowledge],
  );

  const forgetSessions = useCallback(
    (ids: string[], into?: string) => {
      const set = new Set(ids);
      // A compressed chat's open tab moves to its replacement.
      if (into && ids[0]) {
        const to: TabRef = { kind: "session", id: into };
        layoutRef.current = replaceTab(layoutRef.current, `session:${ids[0]}`, to);
        if (activePathRef.current === tabPath({ kind: "session", id: ids[0] }))
          navigate(tabPath(to));
      }
      sessionsRef.current = sessionsRef.current.filter((session) => !set.has(session.id));
      setState((appState) => ({
        ...appState,
        sessions: appState.sessions.filter((session) => !set.has(session.id)),
      }));
      commitLayout(
        removeEverywhere(
          layoutRef.current,
          ids.map((id) => `session:${id}`),
        ),
      );
      setUnread((record) => {
        const data = { ...record };
        ids.forEach((id) => delete data[`session:${id}`]);
        return data;
      });
    },
    [commitLayout],
  );
  const forgetTerminal = useCallback(
    (id: string) => {
      setState((appState) => ({
        ...appState,
        terminals: appState.terminals.filter((terminal) => terminal.id !== id),
      }));
      commitLayout(removeEverywhere(layoutRef.current, [`term:${id}`]));
      setPanelState((panelState) => ({
        ...panelState,
        byProject: Object.fromEntries(
          Object.entries(panelState.byProject).map(([key, data]) => [
            key,
            {
              terms: data.terms.filter((term) => term !== id),
              active: data.active === id ? undefined : data.active,
            },
          ]),
        ),
      }));
    },
    [commitLayout],
  );

  useEffect(() => {
    const hub = getHub();
    const off = hub.subscribe("sessions", (serverMsg) => {
      if (serverMsg.type === "session.updated" && serverMsg.session?.id) {
        const row = serverMsg.session as Session;
        const prev = sessionsRef.current.find((session) => session.id === row.id);
        noteTransition(row, prev?.status);
        if (row.pending_permissions === 0)
          setPerms((record) => (record[row.id]?.length ? { ...record, [row.id]: [] } : record));
        sessionsRef.current = upsertById(sessionsRef.current, row);
        setState((appState) => ({ ...appState, sessions: upsertById(appState.sessions, row) }));
        if (
          prev &&
          (prev.workstream_id !== row.workstream_id ||
            JSON.stringify(prev.ticket_keys) !== JSON.stringify(row.ticket_keys) ||
            prev.analysis_status !== row.analysis_status)
        )
          reloadKnowledgeSoon(row.project_id);
      } else if (serverMsg.type === "terminal.updated" && serverMsg.terminal?.id) {
        const row = serverMsg.terminal as Terminal;
        setState((appState) => ({ ...appState, terminals: upsertById(appState.terminals, row) }));
      } else if (serverMsg.type === "session.deleted" && serverMsg.id) {
        eventStore.forget(serverMsg.id);
        forgetSessions(
          [serverMsg.id],
          serverMsg.reason === "compressed" ? serverMsg.text : undefined,
        );
      } else if (serverMsg.type === "terminal.deleted" && serverMsg.id) {
        forgetTerminal(serverMsg.id);
      } else if (serverMsg.type === "job.updated" && serverMsg.job?.id) {
        setJobs((js) => upsertById(js, serverMsg.job));
        if (serverMsg.job.status !== "running") {
          refresh();
          if (serverMsg.job.project_id) reloadKnowledgeSoon(serverMsg.job.project_id);
        }
      } else if (serverMsg.type === "ai_health.updated") {
        setState((appState) => ({
          ...appState,
          ai_health: serverMsg.ai_health ?? [],
          gpu: serverMsg.gpu ?? appState.gpu,
        }));
      } else if (serverMsg.type === "todo.updated" && serverMsg.todo?.id) {
        const row = serverMsg.todo;
        setState((appState) => ({
          ...appState,
          todos: [row, ...appState.todos.filter((todo) => todo.id !== row.id)].sort(
            (first, second) => second.id - first.id,
          ),
        }));
      } else if (serverMsg.type === "todo.deleted" && serverMsg.id) {
        setState((appState) => ({
          ...appState,
          todos: appState.todos.filter((todo) => String(todo.id) !== serverMsg.id),
        }));
      } else if (serverMsg.type === "work_ticket.updated" && serverMsg.work_ticket?.id) {
        const row = serverMsg.work_ticket;
        setState((appState) => ({
          ...appState,
          work_tickets: [
            ...appState.work_tickets.filter((ticket) => ticket.id !== row.id),
            { ...appState.work_tickets.find((ticket) => ticket.id === row.id), ...row },
          ],
        }));
      } else if (serverMsg.type === "work_ticket.deleted" && serverMsg.id) {
        setState((appState) => ({
          ...appState,
          work_tickets: appState.work_tickets.filter((ticket) => ticket.id !== serverMsg.id),
        }));
      } else if (serverMsg.type === "routine.updated" && serverMsg.routine?.id) {
        const row = serverMsg.routine;
        setState((appState) => ({
          ...appState,
          routines: [...appState.routines.filter((routine) => routine.id !== row.id), row].sort(
            (first, second) => first.id - second.id,
          ),
        }));
      } else if (serverMsg.type === "routine.deleted" && serverMsg.id) {
        setState((appState) => ({
          ...appState,
          routines: appState.routines.filter((routine) => String(routine.id) !== serverMsg.id),
        }));
      } else if (serverMsg.type === "board.note" && serverMsg.note) {
        const noteItem = serverMsg.note;
        setLastNote(noteItem);
        setBoardVersion((count) => count + 1);
        if (noteItem.target_session_id)
          setState((appState) => ({
            ...appState,
            sessions: appState.sessions.map((session) =>
              session.id === noteItem.target_session_id
                ? { ...session, notes_waiting: (session.notes_waiting ?? 0) + 1 }
                : session,
            ),
          }));
      }
    });
    return off;
  }, [noteTransition, forgetSessions, forgetTerminal, refresh, reloadKnowledgeSoon]);

  useEffect(() => {
    refresh();
    api
      .jobs()
      .then(setJobs)
      .catch(() => {});
  }, [refresh]);
  useEffect(() => {
    // Coming back to the tab fires both focus and visibilitychange: refresh once.
    let last = Date.now();
    const onVis = () => {
      if (!document.hidden && Date.now() - last > 3000) {
        last = Date.now();
        refresh();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, [refresh]);
  const projectIds = state.projects.map((project) => project.id).join(",");
  useEffect(() => {
    if (projectIds) projectIds.split(",").forEach((id) => loadKnowledge(id));
  }, [projectIds, loadKnowledge]);
  useEffect(() => {
    if (!jobs.some((j) => j.status !== "running")) return;
    const setTimeoutItem = window.setTimeout(
      () => setJobs((js) => js.filter((j) => j.status === "running")),
      8000,
    );
    return () => window.clearTimeout(setTimeoutItem);
  }, [jobs]);

  useEffect(() => {
    const hub = getHub();
    // Each (re)connect reloads state, since changes made while it was down were not pushed (shares
    // the boot request if still in flight). Slack goes first: what came in while away is what
    // matters most on coming back. The hub replays which Slack live connections are up, so the old
    // ones are forgotten.
    const offStatus = hub.onStatus((flag) => {
      setConnected(flag);
      if (flag) {
        setSlackLive({});
        api.slackNotes().then(setSlackInbox, () => {});
        refresh();
      }
    });
    const off = hub.subscribe("nodes", (serverMsg) => {
      if (serverMsg.type === "slack.unread") {
        setSlackBadges((record) => ({ ...record, [serverMsg.node_id]: serverMsg.event }));
        return;
      }
      if (serverMsg.type === "slack.live") {
        setSlackLive((record) => ({ ...record, [serverMsg.node_id]: serverMsg.event.connected }));
        return;
      }
      if (serverMsg.type === "slack.notify") {
        const item = serverMsg.event;
        setSlackInbox((list) =>
          list.some((slackInboxItem) => slackInboxItem.id === item.id)
            ? list
            : [item, ...list].slice(0, 100),
        );
        slackNotify.current(serverMsg.node_id, item.note);
        return;
      }
      if (serverMsg.type === "slack.read") {
        readLocally(new Set(serverMsg.event.ids));
        return;
      }
      if (serverMsg.type !== "node.status") return;
      setState((appState) => {
        // Coming back online may be a self-update; the snapshot carries the new version and
        // update_waiting.
        if (
          serverMsg.online &&
          appState.nodes.some((node) => node.id === serverMsg.node_id && !node.online)
        )
          queueMicrotask(refresh);
        return {
          ...appState,
          nodes: appState.nodes.map((node) =>
            node.id === serverMsg.node_id
              ? ({ ...node, ...serverMsg, id: node.id, type: undefined } as any)
              : node,
          ),
        };
      });
    });
    return () => {
      off();
      offStatus();
    };
  }, [refresh, readLocally]);

  const patchSession = useCallback((id: string, partial: Partial<Session>) => {
    setState((appState) => ({
      ...appState,
      sessions: appState.sessions.map((session) =>
        session.id === id ? { ...session, ...partial } : session,
      ),
    }));
  }, []);

  const patchTerminal = useCallback((id: string, partial: Partial<Terminal>) => {
    setState((appState) => ({
      ...appState,
      terminals: appState.terminals.map((terminal) =>
        terminal.id === id ? { ...terminal, ...partial } : terminal,
      ),
    }));
  }, []);

  const resolvePerm = useCallback((sid: string, rid: string) => {
    setPerms((record) =>
      record[sid]?.includes(rid)
        ? { ...record, [sid]: record[sid].filter((text) => text !== rid) }
        : record,
    );
  }, []);

  useEffect(() => {
    if (typeof Notification === "undefined" || Notification.permission !== "default") return;
    const ask = () => {
      Notification.requestPermission().catch(() => {});
    };
    window.addEventListener("pointerdown", ask, { once: true });
    return () => window.removeEventListener("pointerdown", ask);
  }, []);

  const visibleKeys = [...visibleRef.current].sort().join(",");
  useEffect(() => {
    const clear = () => {
      if (document.hidden) return;
      const vis = visibleRef.current;
      setUnread((record) => {
        if (![...vis].some((text) => record[text])) return record;
        const data = { ...record };
        vis.forEach((text) => delete data[text]);
        return data;
      });
      setViewedSeq((old) => {
        const next = { ...old };
        let changed = false;
        for (const session of sessionsRef.current)
          if (
            vis.has(`session:${session.id}`) &&
            (session.attention_seq ?? 0) > (next[session.id] ?? 0)
          ) {
            next[session.id] = session.attention_seq!;
            changed = true;
          }
        if (!changed) return old;
        save("sw.viewedSeq", next);
        return next;
      });
    };
    clear();
    document.addEventListener("visibilitychange", clear);
    return () => document.removeEventListener("visibilitychange", clear);
  }, [visibleKeys, state.sessions]);

  const silenced = (session: Session) =>
    (session.read_seq ?? 0) > 0 && (session.read_seq ?? 0) >= (session.attention_seq ?? 0);
  const unread = useMemo(() => {
    const out = { ...localUnread };
    for (const session of state.sessions) {
      const key = `session:${session.id}`;
      if (silenced(session)) delete out[key];
      else if (
        (session.attention_seq ?? 0) >
          Math.max(session.read_seq ?? 0, viewedSeq[session.id] ?? 0) &&
        !visibleRef.current.has(key)
      )
        out[key] = true;
    }
    return out;
  }, [localUnread, state.sessions, visibleKeys, viewedSeq]);
  const permCount = useCallback(
    (session: Session) => (silenced(session) ? 0 : pendingCount(session, perms[session.id])),
    [perms],
  );
  const total =
    state.sessions.reduce((total, session) => total + permCount(session), 0) +
    state.nodes.reduce(
      (total, node) =>
        total +
        Math.max(
          slackBadges[node.id] ? slackBadges[node.id].dms + slackBadges[node.id].mentions : 0,
          slackInbox.filter(
            (slackInboxItem) => slackInboxItem.node_id === node.id && !slackInboxItem.read,
          ).length,
        ),
      0,
    );
  useEffect(() => {
    document.title = total ? `(${total}) ${BASE_TITLE}` : BASE_TITLE;
    setBadge(total);
  }, [total]);

  sessionsRef.current = state.sessions;
  const updateCache = useCallback(
    (sid: string, callback: (sessionCache: SessionCache) => SessionCache) => {
      cacheStore.update(sid, callback);
      const sessionCache = cacheStore.values[sid];
      if (sessionCache?.events.size)
        eventStore.persist(sid, sessionCache.events, sessionCache.earliest);
    },
    [],
  );

  const activeSession = activeKey?.startsWith("session:") ? activeKey.slice(8) : "";
  const fullIds = [
    ...new Set([
      ...tabs.filter((tab) => tab.kind === "session").map((tab) => tab.id),
      ...(activeSession ? [activeSession] : []),
    ]),
  ];
  const lightIds = state.sessions
    .filter(
      (session) =>
        !session.archived &&
        (session.status === "running" || session.status === "idle") &&
        !fullIds.includes(session.id),
    )
    .reverse()
    .sort(
      (first, second) => Number(second.status === "running") - Number(first.status === "running"),
    )
    .slice(0, Math.max(0, MAX_LIGHT - fullIds.length))
    .map((session) => session.id);
  const watchedIds = [...fullIds.map((i) => `${i}|full`), ...lightIds.map((i) => `${i}|light`)]
    .sort()
    .join(",");
  const subsRef = useRef(new Map<string, { mode: string; off: () => void }>());

  const watch = useCallback(
    (sid: string, light: boolean) => {
      const key = `session:${sid}`;
      const startedAt = Date.now();
      const pending = new Set<string>();
      const setPending = () => setPerms((record) => ({ ...record, [sid]: [...pending] }));
      const notify = (what: string, seq: number) => {
        const session = sessionsRef.current.find((session) => session.id === sid);
        if (seq <= (session?.read_seq ?? 0)) return;
        const live = Date.now() - startedAt > 1500;
        if (!live) return;
        if (visibleRef.current.has(key) && !document.hidden) return;
        setUnread((record) => ({ ...record, [key]: true }));
        if (
          typeof Notification !== "undefined" &&
          Notification.permission === "granted" &&
          !(document.hidden && pushHere)
        ) {
          const title =
            sessionsRef.current.find((session) => session.id === sid)?.title ?? "Session";
          try {
            new Notification(`${title}`, { body: what, tag: key });
          } catch {}
        }
      };
      const status = () => sessionsRef.current.find((session) => session.id === sid)?.status;
      let off: (() => void) | undefined,
        dead = false;
      const start = () => {
        if (dead) return;
        if (!light) {
          const saved = eventStore.take(sid);
          if (saved?.events.length && !cacheStore.values[sid]?.events.size)
            cacheStore.update(sid, (sessionCache) => ({
              ...sessionCache,
              events: new Map(saved.events.map((event) => [event.seq, event])),
              earliest: saved.earliest,
            }));
        }
        // Sidebar watchers only need live events; an open chat only needs what its cache lacks.
        const cached = cacheStore.values[sid]?.events;
        const since = light ? -1 : cached?.size ? Math.max(...cached.keys()) : 0;
        // On a slow link a fresh chat opens with just its tail; older events load on scroll.
        off = subscribe(
          since,
          !light && since === 0 && getNetSpeed() === "slow" ? SLOW_HIST : undefined,
        );
      };
      if (light) start();
      // A chat with nothing cached waits briefly for the first ping so it opens sized to the link.
      else
        eventStore.ready.then(() =>
          !cacheStore.values[sid]?.events.size && !eventStore.has(sid)
            ? (getHub(), whenDecided().then(start))
            : start(),
        );
      return () => {
        dead = true;
        off?.();
      };
      function subscribe(since: number, histLimit?: number) {
        return getHub().subscribe(
          key,
          (serverMsg) => {
            if (serverMsg.type === "session.history_truncated") {
              if (light) return;
              updateCache(sid, (sessionCache) => {
                const seqs = [...sessionCache.events.keys()];
                // Too far behind: the hub starts over from a recent page, so drop what no longer
                // joins up.
                if (seqs.length && Math.max(...seqs) < serverMsg.first_seq - 1) {
                  const events = new Map(
                    [...sessionCache.events].filter(([count]) => count >= serverMsg.first_seq),
                  );
                  return { ...sessionCache, events, earliest: serverMsg.first_seq };
                }
                if (seqs.some((seq) => seq < serverMsg.first_seq)) return sessionCache;
                return sessionCache.earliest === serverMsg.first_seq
                  ? sessionCache
                  : { ...sessionCache, earliest: serverMsg.first_seq };
              });
            } else if (serverMsg.type === "session.exit") {
              patchSession(sid, {
                status: serverMsg.reason === "signin" ? "sleeping" : "exited",
                background_tasks: 0,
                ...((serverMsg.code !== 0 || serverMsg.error) && serverMsg.seq
                  ? { attention_seq: serverMsg.seq }
                  : {}),
              });
              if (serverMsg.code !== 0 || serverMsg.error)
                notify("Session failed", serverMsg.seq ?? 0);
            } else if (serverMsg.type === "session.event") {
              const eventItem = serverMsg.event;
              const ut = userText(eventItem);
              const echoed = ut ?? (userImages(eventItem).length ? "" : null);
              if (!light)
                updateCache(sid, (sessionCache) => {
                  if (sessionCache.events.has(serverMsg.seq)) return sessionCache;
                  const events = new Map(sessionCache.events);
                  events.set(serverMsg.seq, { seq: serverMsg.seq, event: eventItem });
                  let pendingItem = sessionCache.pending;
                  if (echoed != null) {
                    // Match on the tail too: a prefix the hub or agent adds (notes from other
                    // tabs) must not leave the local copy stuck as "Working…" forever.
                    const i = pendingItem.findIndex(
                      (pendingMsg) =>
                        pendingMsg.text === echoed ||
                        (pendingMsg.text.trim() !== "" &&
                          echoed.trimEnd().endsWith(pendingMsg.text.trim())),
                    );
                    if (i >= 0) pendingItem = pendingItem.filter((_, index) => index !== i);
                  }
                  return { ...sessionCache, events, pending: pendingItem };
                });
              if (
                eventItem?.type === "system" &&
                eventItem.subtype === "background_tasks_changed" &&
                Array.isArray(eventItem.tasks)
              )
                patchSession(sid, { background_tasks: eventItem.tasks.length });
              if (eventItem?.type === "result") {
                if (status() === "running") patchSession(sid, { status: "idle" });
              } else if (eventItem?.type === "assistant" || echoed != null) {
                if (status() === "idle") patchSession(sid, { status: "running" });
              }
              if (
                ["permission_request", "result", "error"].includes(eventItem?.type) ||
                (eventItem?.type === "stalled" && !eventItem.resolved)
              )
                patchSession(sid, {
                  attention_seq: Math.max(
                    serverMsg.seq,
                    sessionsRef.current.find((session) => session.id === sid)?.attention_seq ?? 0,
                  ),
                });
              if (eventItem?.type === "error") notify("Turn failed", serverMsg.seq);
              if (eventItem?.type === "auth_required") {
                patchSession(sid, {
                  attention_seq: Math.max(
                    serverMsg.seq,
                    sessionsRef.current.find((session) => session.id === sid)?.attention_seq ?? 0,
                  ),
                });
                const agentNames = {
                  codex: "Codex",
                  claude: "Claude",
                  copilot: "Copilot",
                } as Record<string, string>;
                notify(
                  `${agentNames[eventItem.agent] ?? "The agent"} needs you to sign in again`,
                  serverMsg.seq,
                );
              }
              if (eventItem?.type === "stalled" && !eventItem.resolved)
                notify(
                  Array.isArray(eventItem.waiting_on) && eventItem.waiting_on.length
                    ? `Stuck on ${eventItem.waiting_on[0]}`
                    : "No response from the model",
                  serverMsg.seq,
                );
              if (eventItem?.type === "switchboard_context")
                patchSession(sid, { notes_waiting: 0 });
              if (
                eventItem?.type === "permission_request" &&
                typeof eventItem.request_id === "string"
              ) {
                pending.add(eventItem.request_id);
                setPending();
                notify(
                  eventItem.tool_name === "AskUserQuestion"
                    ? "Asked a question"
                    : `Permission requested: ${eventItem.tool_name ?? "tool"}`,
                  serverMsg.seq,
                );
              } else if (
                eventItem?.type === "permission_response" &&
                pending.delete(String(eventItem.request_id))
              )
                setPending();
              else if (eventItem?.type === "result") {
                const total =
                  typeof eventItem.total_cost_usd === "number"
                    ? eventItem.total_cost_usd
                    : typeof eventItem.cost_usd === "number"
                      ? eventItem.cost_usd
                      : undefined;
                const live = Date.now() - startedAt > 1500;
                patchMeta(sid, (sessionMeta) => ({
                  ...sessionMeta,
                  ...(live ? { at: Date.now(), since: undefined } : {}),
                  ...(total != null
                    ? {
                        total,
                        cost:
                          sessionMeta.total != null && total >= sessionMeta.total
                            ? total - sessionMeta.total
                            : total,
                      }
                    : {}),
                }));
                notify("Finished its turn", serverMsg.seq);
              }
            }
          },
          since,
          histLimit,
        );
      }
    },
    [updateCache, patchSession, patchMeta],
  );

  useEffect(() => {
    const want = new Map(
      watchedIds
        .split(",")
        .filter(Boolean)
        .map((text) => text.split("|") as [string, string]),
    );
    const full = new Set([...want].filter(([, value]) => value === "full").map(([id]) => id));
    for (const [sid, sub] of subsRef.current)
      if (want.get(sid) !== sub.mode) {
        sub.off();
        subsRef.current.delete(sid);
      }
    setPerms((record) =>
      Object.keys(record).every((key) => want.has(key))
        ? record
        : Object.fromEntries(Object.entries(record).filter(([text]) => want.has(text))),
    );
    cacheStore.retain(full);
    for (const [sid, mode] of want)
      if (!subsRef.current.has(sid))
        subsRef.current.set(sid, { mode, off: watch(sid, mode === "light") });
  }, [watchedIds, watch]);
  useEffect(
    () => () => {
      subsRef.current.forEach((data) => data.off());
      subsRef.current.clear();
    },
    [],
  );

  const addPending = useCallback(
    (sid: string, text: string, images?: string[], files?: AttachedFile[]) => {
      // Notes waiting now ride along with this message; the row under it shows them.
      const notes = sessionsRef.current.find((session) => session.id === sid)?.notes_waiting;
      if (notes) patchSession(sid, { notes_waiting: 0 });
      updateCache(sid, (sessionCache) => ({
        ...sessionCache,
        pending: [...sessionCache.pending, { text, images, files, notes }],
      }));
    },
    [updateCache, patchSession],
  );

  const loadEarlier = useCallback(
    async (sid: string) => {
      const sessionCache = cacheStore.values[sid];
      if (!sessionCache || sessionCache.earliest == null || sessionCache.loadingEarlier) return;
      updateCache(sid, (sessionCache) => ({ ...sessionCache, loadingEarlier: true }));
      try {
        const pageSize = getNetSpeed() === "slow" ? SLOW_PAGE : PAGE;
        const page = await api.sessionEvents(sid, sessionCache.earliest, pageSize);
        updateCache(sid, (sessionCache) => {
          const events = new Map(sessionCache.events);
          for (const event of page) events.set(event.seq, event);
          const lowest = page.length ? Math.min(...page.map((event) => event.seq)) : undefined;
          return {
            ...sessionCache,
            events,
            loadingEarlier: false,
            earliest: page.length >= pageSize && lowest != null ? lowest : undefined,
          };
        });
      } catch {
        updateCache(sid, (sessionCache) => ({ ...sessionCache, loadingEarlier: false }));
      }
    },
    [updateCache],
  );

  const closeTerminal = useCallback(
    (id: string) => {
      const hub = getHub();
      let done = false;
      let off = () => {};
      let timer = 0;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        off();
        refresh();
      };
      patchTerminal(id, { status: "exited" });
      off = hub.subscribe(`term:${id}`, (serverMsg) => {
        if (serverMsg.type === "term.exit") {
          patchTerminal(id, { status: "exited" });
          finish();
        }
      });
      timer = window.setTimeout(finish, 2000);
      hub.send({ type: "term.close", term_id: id });
      commitLayout(removeEverywhere(layoutRef.current, [`term:${id}`]));
      setPanelState((panelState) => ({
        ...panelState,
        byProject: Object.fromEntries(
          Object.entries(panelState.byProject).map(([key, data]) => [
            key,
            {
              terms: data.terms.filter((term) => term !== id),
              active: data.active === id ? undefined : data.active,
            },
          ]),
        ),
      }));
    },
    [patchTerminal, commitLayout, refresh],
  );
  closeTermRef.current = closeTerminal;

  const openTui = useCallback(
    (session: Session) => {
      const id = rid("term");
      const title = `TUI · ${session.title}`;
      const terminal: Terminal = {
        id,
        project_id: session.project_id,
        node_id: session.node_id,
        cwd: session.cwd,
        title,
        status: "open",
        created_at: new Date().toISOString(),
      };
      setState((st) => ({ ...st, terminals: [...st.terminals, terminal] }));
      getHub().send({
        type: "term.open",
        term_id: id,
        project_id: session.project_id,
        node_id: session.node_id,
        cwd: session.cwd,
        cols: 100,
        rows: 30,
        title,
        resume_session_id: session.id,
      });
      openTab({ kind: "term", id });
    },
    [openTab],
  );

  const openSideShell = useCallback(
    (session: Session, toggle = false) => {
      switchProject(session.project_id);
      const existing = sideShellsRef.current[session.id];
      const term = stateRef.current.terminals.find(
        (terminal) => terminal.id === existing && terminal.status === "open",
      );
      if (toggle && term && findTab(layoutRef.current, `term:${term.id}`) >= 0) {
        closeTerminal(term.id);
        openTab({ kind: "session", id: session.id });
        return;
      }
      if (
        !term &&
        !stateRef.current.nodes.some((node) => node.id === session.node_id && node.online)
      )
        return;
      setCtxOpen(false);
      const id = term?.id ?? rid("term");
      if (!term) {
        const title = `Shell · ${session.title}`;
        const terminal: Terminal = {
          id,
          project_id: session.project_id,
          node_id: session.node_id,
          cwd: session.cwd,
          title,
          status: "open",
          created_at: new Date().toISOString(),
        };
        stateRef.current = {
          ...stateRef.current,
          terminals: [...stateRef.current.terminals, terminal],
        };
        setState((st) => ({ ...st, terminals: upsertById(st.terminals, terminal) }));
        const next = { ...sideShellsRef.current, [session.id]: id };
        sideShellsRef.current = next;
        setSideShells(next);
        getHub().send({
          type: "term.open",
          term_id: id,
          project_id: session.project_id,
          node_id: session.node_id,
          cwd: session.cwd,
          cols: 100,
          rows: 30,
          title,
        });
      }
      const currentItem = layoutRef.current;
      const found = findTab(currentItem, `session:${session.id}`);
      const chatGroup = found >= 0 ? found : currentItem.focus;
      const mobile = window.matchMedia(MOBILE_QUERY).matches;
      const next = openIn(
        openIn(currentItem, { kind: "session", id: session.id }, chatGroup),
        { kind: "term", id },
        mobile ? chatGroup : 1 - chatGroup,
      );
      commitLayout(next);
      navigate(`/t/${id}`);
    },
    [closeTerminal, openTab, commitLayout, navigate, setCtxOpen],
  );

  const projectsRef = useRef(state.projects);
  projectsRef.current = state.projects;
  const newTerminal = useCallback(
    (projectId: string, value?: TerminalOpts | string) => {
      const opts: TerminalOpts = typeof value === "string" ? { agent: value } : (value ?? {});
      const project = projectsRef.current.find((project) => project.id === projectId);
      if (!project) return undefined;
      const id = rid("term");
      const cwd = opts.cwd || project.default_cwd;
      const title = opts.title ?? (opts.agent ? `${agentLabel(opts.agent)} shell` : "Shell");
      const terminal: Terminal = {
        id,
        project_id: project.id,
        node_id: project.node_id,
        cwd,
        title,
        status: "open",
        created_at: new Date().toISOString(),
      };
      setState((appState) => ({ ...appState, terminals: [...appState.terminals, terminal] }));
      getHub().send({
        type: "term.open",
        term_id: id,
        project_id: project.id,
        node_id: project.node_id,
        cwd,
        cols: 100,
        rows: 30,
        title,
        ...(opts.agent ? { agent: opts.agent } : {}),
      });
      if (opts.where === "panel") {
        setPanelState((ps) => {
          const cur = ps.byProject[project.id] ?? { terms: [] };
          return {
            ...ps,
            open: true,
            byProject: { ...ps.byProject, [project.id]: { terms: [...cur.terms, id], active: id } },
          };
        });
      } else openTab({ kind: "term", id }, { side: opts.where === "side" });
      return id;
    },
    [openTab],
  );

  const ticketsCache = useRef(new Map<string, { k?: Knowledge; m: Map<string, Ticket> }>());
  const ticketsOf = useCallback(
    (pid: string) => {
      const knowledgeItem = knowledge[pid];
      if (!knowledgeItem) return emptyTickets;
      const data = ticketsCache.current.get(pid);
      if (data?.k === knowledgeItem) return data.m;
      const lookup = new Map(knowledgeItem.tickets.map((ticket) => [ticket.key, ticket]));
      ticketsCache.current.set(pid, { k: knowledgeItem, m: lookup });
      return lookup;
    },
    [knowledge],
  );

  const projectOfTab = useCallback(
    (tabRef?: TabRef) => {
      if (!tabRef) return undefined;
      switch (tabRef.kind) {
        case "project":
        case "jira":
        case "memory":
        case "slack":
        case "github":
        case "prboard":
        case "todos":
        case "tickets":
        case "routines":
        case "new":
          return tabRef.id;
        case "session":
          return state.sessions.find((session) => session.id === tabRef.id)?.project_id;
        case "term":
          return state.terminals.find((terminal) => terminal.id === tabRef.id)?.project_id;
        case "workstream":
          return state.workstreams.find((workstream) => workstream.id === tabRef.id)?.project_id;
        case "pr":
        case "ticket":
          return tabRef.id.split(":")[0];
      }
    },
    [state],
  );

  // New Slack DMs, mentions and thread replies become desktop notifications; clicking one opens
  // that project's Slack.
  const slackNotify = useRef<(node: string, slackNote: SlackNote) => void>(() => {});
  slackNotify.current = (node, slackNote) => {
    const project = state.projects.find((project) => project.node_id === node);
    if (
      !project ||
      slackNote.quiet ||
      (activeKey === `slack:${project.id}` && !document.hidden) ||
      (document.hidden && pushHere)
    )
      return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      const note = new Notification(slackNoteTitle(slackNote), {
        body: slackNote.text ?? "",
        icon: slackNote.user_image,
        tag: `slack:${node}:${slackNote.channel}:${slackNote.ts ?? ""}`,
      });
      note.onclick = () => {
        window.focus();
        openTab({ kind: "slack", id: project.id });
        if (slackNote.channel)
          openSlackAt(project.id, slackNote.channel, slackNote.ts, slackNote.thread_ts);
        note.close();
      };
    } catch {}
  };

  const value = useMemo<Ctx>(
    () => ({
      state,
      loaded,
      connected,
      refresh,
      patchSession,
      patchTerminal,
      forgetSessions,
      forgetTerminal,
      perms,
      permCount,
      resolvePerm,
      unread,
      meta,
      tabs,
      layout,
      updateLayout,
      focusGroup,
      activeKey,
      openTab,
      closeTab,
      closeTerminal,
      addPending,
      loadEarlier,
      cycleTab,
      drafts,
      openNewChat,
      closeDraft,
      draftStarted,
      setNewChat,
      startChatWith,
      newTerminal,
      openTui,
      sideShells,
      openSideShell,
      paletteOpen,
      setPaletteOpen,
      panel,
      setPanel,
      ctxOpen,
      setCtxOpen,
      knowledge,
      loadKnowledge,
      ticketsOf,
      jobs,
      boardVersion,
      lastNote,
      slackBadges,
      slackLive,
      slackInbox,
      markSlackRead,
      slackCount: (nodeId) => {
        if (!nodeId) return 0;
        const slackBadgesItem = slackBadges[nodeId];
        return Math.max(
          slackBadgesItem ? slackBadgesItem.dms + slackBadgesItem.mentions : 0,
          slackInbox.filter(
            (slackInboxItem) => slackInboxItem.node_id === nodeId && !slackInboxItem.read,
          ).length,
        );
      },
      project: (id) => state.projects.find((project) => project.id === id),
      session: (id) => state.sessions.find((session) => session.id === id),
      terminal: (id) => state.terminals.find((terminal) => terminal.id === id),
      workstream: (id) =>
        id ? state.workstreams.find((workstream) => workstream.id === id) : undefined,
      projectOfTab,
      currentProject,
    }),
    [
      state,
      loaded,
      connected,
      refresh,
      patchSession,
      patchTerminal,
      forgetSessions,
      forgetTerminal,
      perms,
      permCount,
      resolvePerm,
      unread,
      meta,
      tabs,
      layout,
      updateLayout,
      focusGroup,
      activeKey,
      openTab,
      closeTab,
      closeTerminal,
      addPending,
      loadEarlier,
      cycleTab,
      drafts,
      openNewChat,
      closeDraft,
      draftStarted,
      setNewChat,
      startChatWith,
      newTerminal,
      openTui,
      sideShells,
      openSideShell,
      paletteOpen,
      panel,
      setPanel,
      ctxOpen,
      setCtxOpen,
      knowledge,
      loadKnowledge,
      ticketsOf,
      jobs,
      boardVersion,
      lastNote,
      slackBadges,
      slackLive,
      slackInbox,
      markSlackRead,
      projectOfTab,
      currentProject,
    ],
  );

  return (
    <StoreCtx.Provider value={value}>
      <CachesCtx.Provider value={cacheStore}>{children}</CachesCtx.Provider>
    </StoreCtx.Provider>
  );
}
