import { useState } from "react";
import { Link } from "react-router-dom";
import { Columns2, Menu, X } from "lucide-react";
import { closeGroup, moveTab, parseKey, tabKey, tabPath } from "@/lib/layout";
import { useLongPress } from "@/components/ui/longPress";
import { cn } from "@/lib/util";
import { menuAt } from "@/components/ui/ContextMenu";
import { useTabInfo } from "./tabInfo";
import { useStore } from "@/store/storeContext";
import { tabMenu } from "@/lib/actions/tabActions";
import { Count } from "@/components/ui/status";

export const DRAG_TAB = "application/x-sw-tab";
export const DRAG_OPEN = "application/x-sw-open";
export function TabStrip({
  count: count,
  onMenu,
  showMenuButton,
}: {
  count: number;
  onMenu: () => void;
  showMenuButton: boolean;
}) {
  const store = useStore();
  const { layout, activeKey, loaded, updateLayout, openTab, closeTab } = store;
  const group = layout.groups[count];
  const info = useTabInfo();
  const [dropAt, setDropAt] = useState<number | null>(null);
  const longPress = useLongPress<HTMLDivElement>();
  const focused = layout.focus === count && layout.groups.length > 1;
  const visible = group.tabs
    .map((tab) => ({ t: tab, i: info(tab) }))
    .filter(({ i }) => !loaded || i.label !== undefined);
  const shownActive = layout.focus === count ? activeKey : group.active;

  const onDrop = (event: React.DragEvent, index?: number) => {
    setDropAt(null);
    const raw = event.dataTransfer.getData(DRAG_TAB);
    if (raw) {
      event.preventDefault();
      try {
        const parseItem = JSON.parse(raw);
        updateLayout((layout) => moveTab(layout, parseItem.key, parseItem.from, count, index));
      } catch {}
      return;
    }
    const open = event.dataTransfer.getData(DRAG_OPEN);
    const tabRef = open ? parseKey(open) : undefined;
    if (tabRef) {
      event.preventDefault();
      openTab(tabRef, { group: count });
    }
  };
  const accepts = (event: React.DragEvent) =>
    event.dataTransfer.types.includes(DRAG_TAB) || event.dataTransfer.types.includes(DRAG_OPEN);

  return (
    <div
      className={cn(
        "relative flex h-9 shrink-0 items-stretch border-b border-line bg-panel",
        focused && "after:absolute after:inset-x-0 after:top-0 after:h-px after:bg-accent/60",
      )}
      onDragOver={(event) => {
        if (accepts(event)) {
          event.preventDefault();
          setDropAt((count) => count ?? group.tabs.length);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropAt(null);
      }}
      onDrop={(event) => onDrop(event, dropAt ?? undefined)}
    >
      {showMenuButton && (
        <button
          aria-label="Open sidebar"
          onClick={onMenu}
          className={
            "hidden shrink-0 items-center border-r border-line px-3 text-ink-2 " +
            "hover:text-white max-[900px]:flex"
          }
        >
          <Menu size={16} />
        </button>
      )}
      <div
        ref={longPress}
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto scrollbar-none"
        role="tablist"
        aria-label={`Editor group ${count + 1}`}
      >
        {visible.map(({ t: tabRef, i }) => {
          const tabKeyItem = tabKey(tabRef);
          const idx = group.tabs.findIndex((tab) => tabKey(tab) === tabKeyItem);
          const active = shownActive === tabKeyItem;
          return (
            <Link
              key={tabKeyItem}
              to={tabPath(tabRef)}
              role="tab"
              aria-selected={active}
              draggable
              title={i.title ?? i.label}
              onClick={(event) => {
                if (layout.focus !== count) {
                  event.preventDefault();
                  store.focusGroup(count);
                  openTab(tabRef, { group: count });
                }
              }}
              onAuxClick={(event) => {
                if (event.button === 1) {
                  event.preventDefault();
                  closeTab(tabRef, count);
                }
              }}
              onMouseDown={(event) => {
                if (event.button === 1) event.preventDefault();
              }}
              onContextMenu={(event) => menuAt(event, tabMenu(store, tabRef, count))}
              onDragStart={(event) => {
                event.dataTransfer.setData(
                  DRAG_TAB,
                  JSON.stringify({ key: tabKeyItem, from: count }),
                );
                event.dataTransfer.setData("text/plain", i.label ?? tabKeyItem);
                event.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(event) => {
                if (accepts(event)) {
                  event.preventDefault();
                  event.stopPropagation();
                  const boundingClientRect = event.currentTarget.getBoundingClientRect();
                  setDropAt(
                    event.clientX < boundingClientRect.left + boundingClientRect.width / 2
                      ? idx
                      : idx + 1,
                  );
                }
              }}
              onDrop={(event) => {
                event.stopPropagation();
                onDrop(event, dropAt ?? idx);
              }}
              className={cn(
                "group relative flex min-w-[6rem] max-w-[13.75rem] shrink-0 items-center " +
                  "gap-2 border-r border-line pl-3 pr-1.5 text-xs transition-colors",
                active ? "bg-canvas text-white" : "text-ink-3 hover:bg-white/[0.04] hover:text-ink",
              )}
            >
              {active && (
                <span
                  className="absolute inset-x-0 top-0 h-[2px]"
                  style={{
                    background:
                      layout.focus === count ? (i.color ?? "#a277ff") : "rgba(255,255,255,0.15)",
                  }}
                />
              )}
              {active && <span className="absolute inset-x-0 -bottom-px h-px bg-canvas" />}
              {dropAt === idx && (
                <span className="absolute inset-y-1 -left-px w-0.5 rounded bg-accent" />
              )}
              {dropAt === idx + 1 && idx === group.tabs.length - 1 && (
                <span className="absolute inset-y-1 -right-px w-0.5 rounded bg-accent" />
              )}
              <span className="flex w-4 shrink-0 justify-center">{i.icon}</span>
              <span className="min-w-0 flex-1 truncate">{i.label ?? "…"}</span>
              <Count
                count={i.perms}
                tone="amber"
                title={`${i.perms} pending approval${i.perms > 1 ? "s" : ""}`}
              />
              {!!i.badge && (
                <Count count={i.badge} tone="violet" title={`${i.badge} new on Slack`} />
              )}
              {i.unread && !i.perms && (
                <span
                  title="New activity"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-info group-hover:hidden"
                />
              )}
              <button
                aria-label="Close tab"
                className={cn(
                  "icon-btn h-5 w-5",
                  !active && "hover-reveal opacity-0 group-hover:opacity-100",
                )}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  closeTab(tabRef, count);
                }}
              >
                <X size={12} />
              </button>
            </Link>
          );
        })}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 px-1.5">
        {count === layout.groups.length - 1 && (
          <button
            title="Split editor right (Ctrl+\)"
            aria-label="Split editor right"
            className="icon-btn"
            disabled={!group.active}
            onClick={() => {
              const tabRef = group.tabs.find((tab) => tabKey(tab) === group.active);
              if (tabRef) openTab(tabRef, { group: layout.groups.length > 1 ? 1 - count : 1 });
            }}
          >
            <Columns2 size={14} />
          </button>
        )}
        {layout.groups.length > 1 && (
          <button
            title="Close group"
            aria-label="Close editor group"
            className="icon-btn"
            onClick={() => {
              updateLayout((layout) => closeGroup(layout, count));
              group.tabs
                .filter(
                  (tab) => tab.kind === "term" && Object.values(store.sideShells).includes(tab.id),
                )
                .forEach((tab) => store.closeTerminal(tab.id));
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
