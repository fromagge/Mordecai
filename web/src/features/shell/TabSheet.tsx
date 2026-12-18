import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { AppWindow, ChevronRight, LayoutDashboard, Plus, X } from "lucide-react";
import { moveTab, parseKey, tabKey, tabPath, type TabKind } from "@/lib/layout";
import { useLongPress } from "@/components/ui/longPress";
import { cn } from "@/lib/util";
import { menuAt } from "@/components/ui/ContextMenu";
import { useTabInfo, ProjectChip } from "./tabInfo";
import { TabStrip, DRAG_TAB, DRAG_OPEN } from "./TabStrip";
import { TabView } from "./TabView";
import { useStore } from "@/store/storeContext";
import { tabMenu } from "@/lib/actions/tabActions";
import { Count } from "@/components/ui/status";
import { Empty } from "@/components/ui/layout";
import { useActiveViews } from "@/features/chat/viewTrack";

const KEEP_ALIVE = new Set<TabKind>([
  "slack",
  "jira",
  "github",
  "prboard",
  "pr",
  "ticket",
  "todos",
  "tickets",
  "routines",
  "project",
  "memory",
  "workstream",
]);
const MAX_KEPT = 6;

export function TabSheet({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const { tabs, activeKey, loaded, closeTab, currentProject } = store;
  const info = useTabInfo();
  const longPress = useLongPress<HTMLDivElement>();
  const projectItem = currentProject ? store.project(currentProject) : undefined;
  const views = useActiveViews();
  useEffect(() => {
    const callback = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", callback, true);
    return () => window.removeEventListener("keydown", callback, true);
  }, [onClose]);
  const rows = tabs
    .map((tab) => ({ t: tab, i: info(tab) }))
    .filter(({ i }) => !loaded || i.label !== undefined);
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex flex-col justify-end bg-black/55 animate-fade-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Open tabs"
        className={
          "flex max-h-[78vh] flex-col rounded-t-2xl border-t border-line-strong bg-overlay " +
          "pb-safe shadow-sheet animate-sheet-up"
        }
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/15" />
        <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3">
          {projectItem ? (
            <ProjectChip compact />
          ) : (
            <span className="text-sm font-medium text-ink">Tabs</span>
          )}
          <span className="text-xs text-ink-3">{rows.length} open</span>
          <div className="flex-1" />
          <button aria-label="Close" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        {views && (
          <div className="shrink-0 border-b border-line px-2 pb-2">
            <div className="px-2 pb-1 text-2xs text-ink-3">Views in this chat</div>
            {views.views.map((view) => (
              <Link
                key={view.id}
                to={`/s/${views.sessionId}?view=${encodeURIComponent(view.id)}`}
                onClick={onClose}
                className="list-row h-touch gap-3 pr-2"
              >
                <AppWindow size={16} className="shrink-0 text-ink-2" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm">{view.title}</span>
                <span className="shrink-0 text-2xs text-ink-3">v{view.version}</span>
                <ChevronRight size={15} className="shrink-0 text-ink-3" aria-hidden />
              </Link>
            ))}
          </div>
        )}
        <div
          ref={longPress}
          role="tablist"
          aria-label="Open tabs"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
        >
          {rows.map(({ t: tabRef, i }) => {
            const tabKeyItem = tabKey(tabRef);
            const active = activeKey === tabKeyItem;
            return (
              <div key={tabKeyItem} className="list-row h-touch gap-3 pr-1" data-active={active}>
                <span className="flex w-4 shrink-0 justify-center">{i.icon}</span>
                <Link
                  to={tabPath(tabRef)}
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    store.openTab(tabRef);
                    onClose();
                  }}
                  onContextMenu={(event) => {
                    const index = store.layout.groups.findIndex((group) =>
                      group.tabs.some((tab) => tabKey(tab) === tabKeyItem),
                    );
                    menuAt(event, tabMenu(store, tabRef, Math.max(0, index)));
                  }}
                  className="flex h-full min-w-0 flex-1 items-center truncate text-sm"
                >
                  {i.label ?? "…"}
                </Link>
                <Count count={i.perms} tone="amber" />
                {!!i.badge && <Count count={i.badge} tone="violet" />}
                {i.unread && !i.perms && (
                  <span
                    title="New activity"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-info"
                  />
                )}
                <button
                  aria-label="Close tab"
                  className="icon-btn h-9 w-9"
                  onClick={() => closeTab(tabRef)}
                >
                  <X size={15} />
                </button>
              </div>
            );
          })}
          {!rows.length && (
            <div className="px-3 py-6 text-center text-sm text-ink-3">No open tabs</div>
          )}
        </div>
        {projectItem && (
          <div className="flex shrink-0 gap-2 border-t border-line px-4 py-3">
            <button
              className="btn btn-accent flex-1"
              onClick={() => {
                onClose();
                store.openNewChat({ projectId: projectItem.id });
              }}
            >
              <Plus size={14} />
              New chat
            </button>
            <Link to="/" className="btn flex-1" onClick={onClose}>
              <LayoutDashboard size={14} />
              Overview
            </Link>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
export function Group({
  count: countItem,
  outlet,
  onMenu,
  strip = true,
}: {
  count: number;
  outlet: ReactNode;
  onMenu: () => void;
  strip?: boolean;
}) {
  const store = useStore();
  const { layout, activeKey, openTab, updateLayout } = store;
  const group = layout.groups[countItem];
  const [zone, setZone] = useState<"into" | "split" | null>(null);
  const isFocus = layout.focus === countItem;
  const showOutlet = isFocus && !activeKey;
  const key = isFocus ? activeKey : group.active;
  const tabRefItem =
    group.tabs.find((tab) => tabKey(tab) === key) ?? (key ? parseKey(key) : undefined);
  const canSplit = layout.groups.length === 1;
  // Pages (Slack, Jira, GitHub, ...) stay mounted, hidden, once opened, so coming back to one
  // finds its open thread, scroll and drafts as left. Chats and terminals re-render from the
  // store, so they are mounted only while shown.
  const [kept, setKept] = useState<string[]>([]);
  useEffect(() => {
    if (!key || !KEEP_ALIVE.has(parseKey(key)?.kind as TabKind)) return;
    setKept((list) => {
      if (list.includes(key)) return list;
      const next = [...list, key];
      while (next.length > MAX_KEPT) {
        const at = next.findIndex((item) => item !== key);
        next.splice(at, 1);
      }
      return next;
    });
  }, [key]);
  const open = new Set(group.tabs.map(tabKey));
  const mounted = kept.filter((item) => open.has(item));
  if (key && KEEP_ALIVE.has(parseKey(key)?.kind as TabKind) && !mounted.includes(key))
    mounted.push(key);
  const shownKept = !!key && !showOutlet && mounted.includes(key);

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      aria-label={`Editor group ${countItem + 1}`}
      onMouseDownCapture={() => {
        if (!isFocus && group.active) store.focusGroup(countItem);
      }}
    >
      {strip && <TabStrip count={countItem} onMenu={onMenu} showMenuButton={countItem === 0} />}
      <div
        className="relative min-h-0 flex-1 bg-canvas"
        onDragOver={(event) => {
          if (
            !event.dataTransfer.types.includes(DRAG_TAB) &&
            !event.dataTransfer.types.includes(DRAG_OPEN)
          )
            return;
          event.preventDefault();
          const boundingClientRect = event.currentTarget.getBoundingClientRect();
          setZone(
            canSplit && event.clientX > boundingClientRect.left + boundingClientRect.width * 0.6
              ? "split"
              : "into",
          );
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) setZone(null);
        }}
        onDrop={(event) => {
          const zoneItem = zone;
          setZone(null);
          const target = zoneItem === "split" ? 1 : countItem;
          const raw = event.dataTransfer.getData(DRAG_TAB);
          if (raw) {
            event.preventDefault();
            try {
              const parseItem = JSON.parse(raw);
              updateLayout((layout) => moveTab(layout, parseItem.key, parseItem.from, target));
            } catch {}
            return;
          }
          const open = event.dataTransfer.getData(DRAG_OPEN);
          const tt = open ? parseKey(open) : undefined;
          if (tt) {
            event.preventDefault();
            openTab(tt, { group: target });
          }
        }}
      >
        {mounted.map((item) => {
          const tabRef = group.tabs.find((tab) => tabKey(tab) === item) ?? parseKey(item);
          return tabRef ? (
            <div
              key={item}
              className={cn(
                "absolute inset-0 flex min-h-0 min-w-0 flex-col",
                (item !== key || showOutlet) && "hidden",
              )}
            >
              <TabView tabRef={tabRef} />
            </div>
          ) : null;
        })}
        {showOutlet ? (
          outlet
        ) : shownKept ? null : tabRefItem ? (
          <TabView tabRef={tabRefItem} />
        ) : (
          <Empty icon={LayoutDashboard} title="No open tabs" className="h-full">
            Pick a chat from the sidebar, press <kbd className="kbd">Ctrl</kbd>{" "}
            <kbd className="kbd">K</kbd>, or drag a tab here.
          </Empty>
        )}
        {zone && (
          <div className="pointer-events-none absolute inset-0 z-30 p-2 animate-fade-in">
            <div
              className={cn(
                "h-full rounded-lg border-2 border-dashed border-accent/60 bg-accent/10 " +
                  "transition-all",
                zone === "split" && "ml-[50%]",
              )}
            />
          </div>
        )}
      </div>
    </section>
  );
}
