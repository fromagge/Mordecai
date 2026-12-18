import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useDrawerSwipe } from "./useDrawerSwipe";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useMe } from "@/lib/me";
import { startServiceWorker } from "@/lib/push";
import { openSlackAt } from "@/features/slack/slackNotes";
import { parseKey, splitActive, tabKey } from "@/lib/layout";
import { ContextMenuHost } from "@/components/ui/ContextMenu";
import { DialogHost, Modal } from "@/components/ui/Dialogs";
import EditorArea from "./EditorArea";
import Palette from "./Palette";
import Rail from "@/features/rail/Rail";
import { useIsMobile, useMedia } from "@/lib/media";
import { useUsageTracking } from "@/lib/usage";
import StatusBar from "./StatusBar";
import { NewChatFab } from "./NewChatFab";
import SlackCatchUp from "@/features/slack/SlackCatchUp";
import { DRAWER_QUERY } from "@/features/rail/railConstants";
import { useStore } from "@/store/storeContext";
import { deleteSessions } from "@/lib/actions/sessionActions";

const BottomPanel = lazy(() => import("./BottomPanel"));

const SHORTCUTS: [string, string][] = [
  ["Ctrl/⌘ K", "Command palette"],
  ["Ctrl Shift `", "Toggle side shell for current chat"],
  ["Ctrl `", "Toggle terminal panel"],
  ["Ctrl \\", "Split editor right"],
  ["Ctrl I", "Toggle chat context panel"],
  ["Alt 0", "Overview"],
  ["Alt 1–9", "Go to tab N (focused group)"],
  ["Alt [  /  Alt ]", "Previous / next tab"],
  ["Alt W", "Close current tab"],
  ["Alt N", "New chat in current project"],
  ["Alt T", "New terminal in current project"],
  ["Ctrl/⌘ click, Shift click", "Multi-select chats in the sidebar"],
  ["Right click", "Actions for chats, tabs, workstreams…"],
  ["?", "Show this help"],
  ["Esc", "Close dialogs / clear selection"],
];

function Help({ onClose }: { onClose: () => void }) {
  return (
    <Modal label="Keyboard shortcuts" onClose={onClose} width={460}>
      <div className="p-5">
        <h2 className="mb-4 font-hoves text-md font-medium">Keyboard shortcuts</h2>
        <dl className="space-y-2 text-sm">
          {SHORTCUTS.map(([keyItem, value]) => (
            <div key={keyItem} className="flex items-center justify-between gap-4">
              <dt className="text-ink-2">{value}</dt>
              <dd>
                <kbd className="kbd h-5 px-1.5 text-2xs">{keyItem}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Modal>
  );
}

const Fallback = () => (
  <div className="space-y-3 p-8">
    <div className="skeleton h-6 w-48" />
    <div className="skeleton h-24 w-full" />
  </div>
);
export const Lazy = ({ children }: { children: React.ReactNode }) => (
  <Suspense fallback={<Fallback />}>{children}</Suspense>
);

export default function Shell({ onLogout }: { onLogout: () => void }) {
  const store = useStore();
  const {
    layout,
    state,
    closeTab,
    openTab,
    openNewChat,
    newTerminal,
    setPaletteOpen,
    paletteOpen,
    panel,
    setPanel,
    updateLayout,
    ctxOpen,
    setCtxOpen,
    activeKey,
    projectOfTab,
    sideShells,
    openSideShell,
  } = store;
  const { pathname, search } = useLocation();
  useUsageTracking(pathname);
  const navigate = useNavigate();
  const [helpOpen, setHelpOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const me = useMe();
  const drawer = useMedia(DRAWER_QUERY);
  const mobile = useIsMobile();
  const panelMounted = useRef(false);
  if (panel.open) panelMounted.current = true;

  const openNav = useCallback(() => setNavOpen(true), []);
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  // A Slack link from a push notification (/l/<project>?open=<channel>&ts=&thread=) opens that
  // conversation.
  useEffect(() => {
    const uRLSearchParams = new URLSearchParams(search);
    const channel = uRLSearchParams.get("open");
    if (!pathname.startsWith("/l/") || !channel) return;
    openSlackAt(
      decodeURIComponent(pathname.slice(3)),
      channel,
      uRLSearchParams.get("ts") ?? undefined,
      uRLSearchParams.get("thread") ?? undefined,
    );
    navigate(pathname, { replace: true });
  }, [pathname, search, navigate]);
  useEffect(() => {
    startServiceWorker();
    if (!("serviceWorker" in navigator)) return;
    const fromWorker = (event: MessageEvent) => {
      if (event.data?.type !== "open" || typeof event.data.url !== "string") return;
      const uRL = new URL(event.data.url, location.origin);
      if (uRL.origin === location.origin) navigate(uRL.pathname + uRL.search);
    };
    navigator.serviceWorker.addEventListener("message", fromWorker);
    return () => navigator.serviceWorker.removeEventListener("message", fromWorker);
  }, [navigate]);
  useEffect(() => {
    if (!drawer) setNavOpen(false);
  }, [drawer]);
  useEffect(() => {
    if (mobile)
      setPanel((panelState) => (panelState.open ? { ...panelState, open: false } : panelState));
  }, [mobile, setPanel]);

  useEffect(() => {
    if (!drawer) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && navOpen) {
        event.stopPropagation();
        setNavOpen(false);
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [drawer, navOpen]);
  const closeNav = useCallback(() => setNavOpen(false), []);
  useDrawerSwipe(drawer, navOpen, pathname.startsWith("/s/"), openNav, closeNav);

  useEffect(() => {
    const currentProject = () =>
      projectOfTab(activeKey ? parseKey(activeKey) : undefined) ?? state.projects[0]?.id;
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      const typing =
        !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
      if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(!paletteOpen);
        return;
      }
      if (
        event.ctrlKey &&
        event.shiftKey &&
        !event.altKey &&
        !event.metaKey &&
        event.code === "Backquote"
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const id = activeKey?.startsWith("session:")
          ? activeKey.slice(8)
          : Object.keys(sideShells).find((sid) => `term:${sideShells[sid]}` === activeKey);
        const chat = state.sessions.find((session) => session.id === id);
        if (chat) openSideShell(chat, true);
        return;
      }
      if (
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        (event.code === "Backquote" || event.key === "`")
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setPanel((panelState) => ({ ...panelState, open: !panelState.open }));
        return;
      }
      if (mod && (event.code === "Backslash" || event.key === "\\")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!mobile) updateLayout(splitActive);
        return;
      }
      if (
        mod &&
        !event.shiftKey &&
        (event.code === "KeyI" || event.key.toLowerCase() === "i") &&
        activeKey?.startsWith("session:")
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setCtxOpen(!ctxOpen);
        return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        // e.code, not e.key: on macOS Alt+digit/letter produces a different character.
        const tabs = layout.groups[layout.focus]?.tabs ?? [];
        const live = tabs.filter((tab) => {
          if (tab.kind === "session")
            return state.sessions.some((session) => session.id === tab.id);
          if (tab.kind === "term")
            return state.terminals.some((terminal) => terminal.id === tab.id);
          if (tab.kind === "workstream")
            return state.workstreams.some((workstream) => workstream.id === tab.id);
          if (tab.kind === "ticket" || tab.kind === "pr") return true;
          return state.projects.some((project) => project.id === tab.id);
        });
        const go = (i: number) => {
          const liveItem = live[i];
          if (liveItem) {
            event.preventDefault();
            openTab(liveItem);
          }
        };
        if (event.code === "Digit0") {
          event.preventDefault();
          navigate("/");
          return;
        }
        const digit = event.code.match(/^Digit([1-9])$/);
        if (digit) return go(Number(digit[1]) - 1);
        if (event.code === "BracketLeft" || event.code === "BracketRight") {
          if (!live.length) return;
          const dir = event.code === "BracketRight" ? 1 : -1;
          const i = live.findIndex((tabRef) => tabKey(tabRef) === activeKey);
          return go((i + dir + live.length * 2) % live.length);
        }
        if (event.code === "KeyW") {
          const tabRef = activeKey ? parseKey(activeKey) : undefined;
          if (tabRef) {
            event.preventDefault();
            closeTab(tabRef, layout.focus);
          }
          return;
        }
        if (event.code === "KeyN" || event.code === "KeyT") {
          const pid = currentProject();
          if (!pid) return;
          event.preventDefault();
          if (event.code === "KeyN") openNewChat({ projectId: pid });
          else newTerminal(pid);
        }
        return;
      }
      if (event.key === "?" && !typing && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        setHelpOpen((flag) => !flag);
      }
      if (
        event.key === "Delete" &&
        !typing &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !(document.activeElement as HTMLElement | null)?.closest(".xterm")
      ) {
        const tabRef = activeKey ? parseKey(activeKey) : undefined;
        const railSelection = document.querySelector('[data-session][aria-selected="true"]');
        if (tabRef?.kind === "session" && !railSelection) {
          event.preventDefault();
          deleteSessions(store, [tabRef.id]);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [
    layout,
    state,
    activeKey,
    closeTab,
    openTab,
    openNewChat,
    newTerminal,
    setPaletteOpen,
    paletteOpen,
    navigate,
    setPanel,
    updateLayout,
    ctxOpen,
    setCtxOpen,
    projectOfTab,
    mobile,
    sideShells,
    openSideShell,
  ]);

  return (
    <div
      className="flex h-full flex-col"
      onClickCapture={(event) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return;
        const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
        if (!link || link.querySelector(".lucide-external-link")) return;
        const url = link.href.match(
          /^(https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*)(?:[?#].*)?$/,
        )?.[1];
        const ticket = link.href.match(
          /^https:\/\/[a-z0-9-]+\.atlassian\.net\/browse\/([A-Z][A-Z0-9_]+-[0-9]+)(?:[?#].*)?$/,
        )?.[1];
        const projectId =
          store.currentProject || projectOfTab(activeKey ? parseKey(activeKey) : undefined);
        if ((!url && !ticket) || !projectId) return;
        event.preventDefault();
        event.stopPropagation();
        if (url) openTab({ kind: "pr", id: `${projectId}:${encodeURIComponent(url)}` });
        else openTab({ kind: "ticket", id: `${projectId}:${ticket}` });
      }}
    >
      <div className="flex min-h-0 flex-1">
        {drawer && (
          <div
            aria-hidden="true"
            data-nav-backdrop
            className={
              "fixed inset-0 z-30 bg-black/55 backdrop-blur-[1px] " +
              "transition-opacity duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] " +
              (navOpen ? "opacity-100" : "pointer-events-none opacity-0")
            }
            onClick={() => setNavOpen(false)}
          />
        )}
        <Rail
          me={me}
          onLogout={onLogout}
          onHelp={() => setHelpOpen(true)}
          navOpen={navOpen}
          onClose={() => setNavOpen(false)}
        />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className={panel.open && panel.maximized ? "hidden" : "min-h-0 flex-1"}>
            <EditorArea
              outlet={
                <Lazy>
                  <Outlet />
                </Lazy>
              }
              onMenu={() => setNavOpen(true)}
            />
          </div>
          {panelMounted.current && (
            <div
              className={
                panel.open
                  ? panel.maximized
                    ? "flex min-h-0 flex-1 flex-col"
                    : "contents"
                  : "hidden"
              }
            >
              <Suspense fallback={null}>
                <BottomPanel />
              </Suspense>
            </div>
          )}
        </main>
      </div>
      {drawer && <NewChatFab aboveStatusBar={!mobile} />}
      {!mobile && <StatusBar />}
      <SlackCatchUp />
      <Palette />
      <ContextMenuHost />
      <DialogHost />
      {helpOpen && <Help onClose={() => setHelpOpen(false)} />}
    </div>
  );
}
