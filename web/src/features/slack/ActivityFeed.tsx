import { useCallback, useEffect, useState } from "react";
import { Bell, PanelTop, Rows3, RefreshCw } from "lucide-react";
import { api } from "@/api/client";
import { toast } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { type SlackChannel, type SlackMessage, type ActivityItem } from "@/types/slackConversation";
import { type ActivityTab, ACTIVITY_TABS } from "./activityTabs";
import { PaneHeader, paneTitle, Skeleton } from "./PaneParts";
import { where } from "./conversationNames";
import { fmtDay } from "./slackFormat";
import { ActivityCard } from "./ActivityCard";
import { ActivityRow } from "./ActivityRow";
import { Empty } from "@/components/ui/layout";

export function ActivityFeed({
  nodeId,
  me,
  chanById,
  selected,
  onOpen,
  onChat,
  onBack,
  layout,
  setLayout,
}: {
  layout: "list" | "cards";
  setLayout: (kind: "list" | "cards") => void;
  nodeId: string;
  me?: string;
  chanById: (id: string) => SlackChannel | undefined;
  selected: { channel: string; ts: string } | null;
  onOpen: (channel: string, ts: string) => void;
  onChat: (label: string, channel: string, slackMessage: SlackMessage) => void;
  onBack?: () => void;
}) {
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [fallback, setFallback] = useState<false | string>(false);
  const [tab, setTab] = useState<ActivityTab>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const fetchItems = useCallback(
    (fresh = false, quiet = false) => {
      if (!quiet) setItems(null);
      const show = (data: {
        items: ActivityItem[];
        fallback?: boolean;
        fallback_reason?: string;
      }) => {
        setItems(data.items ?? []);
        setFallback(
          data.fallback ? data.fallback_reason || "the activity feed isn't available" : false,
        );
      };
      api
        .rpc<{ items: ActivityItem[]; fallback?: boolean; fallback_reason?: string }>(
          nodeId,
          "slack.activity",
          { limit: 40 },
          { fresh, onUpdate: show },
        )
        .then(show)
        .catch((value) => {
          if (quiet) return;
          setItems([]);
          toast(String(value?.message ?? value), "error");
        });
    },
    [nodeId],
  );
  useEffect(() => {
    fetchItems();
  }, [fetchItems]);
  // Like Slack's Activity, keep it current while it's open: every minute and on returning to the
  // tab.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") fetchItems(false, true);
    };
    const timer = window.setInterval(tick, 60000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [fetchItems]);
  const isDM = (it: ActivityItem) => {
    const chanByIdItem = chanById(it.channel);
    return chanByIdItem
      ? chanByIdItem.kind === "im" || chanByIdItem.kind === "mpim"
      : /^D/.test(it.channel);
  };
  const inTab = (it: ActivityItem, kindItem: ActivityTab) =>
    kindItem === "all" || (kindItem === "dms" ? isDM(it) : it.kind === kindItem);
  const shown = items?.filter((it) => inTab(it, tab) && (!unreadOnly || it.unread));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneHeader
        onBack={onBack}
        actions={
          <>
            <button
              className={cn(
                "inline-flex h-7 items-center rounded-md border px-2 text-3xs font-bold " +
                  "transition-colors",
                unreadOnly
                  ? "border-[#1d9bd1] bg-[#1d9bd1]/15 text-[var(--sk-strong)]"
                  : "border-[var(--sk-line)] text-[var(--sk-muted)] hover:text-[var(--sk-strong)]",
              )}
              aria-pressed={unreadOnly}
              onClick={() => setUnreadOnly(!unreadOnly)}
            >
              Unreads
            </button>
            <span className="flex items-center">
              <button
                className={cn(
                  "sk-icon-btn",
                  layout === "cards" && "!bg-[var(--sk-tint2)] !text-[var(--sk-strong)]",
                )}
                aria-pressed={layout === "cards"}
                aria-label="Card view"
                title="Card view"
                onClick={() => setLayout("cards")}
              >
                <PanelTop size={16} />
              </button>
              <button
                className={cn(
                  "sk-icon-btn",
                  layout === "list" && "!bg-[var(--sk-tint2)] !text-[var(--sk-strong)]",
                )}
                aria-pressed={layout === "list"}
                aria-label="List view"
                title="List view"
                onClick={() => setLayout("list")}
              >
                <Rows3 size={16} />
              </button>
            </span>
            <button
              className="sk-icon-btn"
              aria-label="Refresh activity"
              title="Refresh"
              onClick={() => fetchItems(true)}
            >
              <RefreshCw size={14} />
            </button>
          </>
        }
      >
        <h1 className={paneTitle}>Activity</h1>
        {fallback && (
          <p className="text-3xs text-[var(--sk-muted)]" title={fallback}>
            Showing mentions only — Slack refused the activity feed (
            {fallback.replace(/^Slack activity\.feed: /, "")})
          </p>
        )}
      </PaneHeader>
      {!fallback && (
        <nav
          role="tablist"
          aria-label="Activity filter"
          className={
            "flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--sk-line)] px-3 " +
            "scrollbar-none"
          }
        >
          {ACTIVITY_TABS.map((data) => {
            const unread = items?.filter((it) => it.unread && inTab(it, data.id)).length ?? 0;
            return (
              <button
                key={data.id}
                role="tab"
                aria-selected={tab === data.id}
                onClick={() => setTab(data.id)}
                className={cn(
                  "-mb-px flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-2 text-xs " +
                    "font-bold transition-colors",
                  tab === data.id
                    ? "border-[var(--sk-strong)] text-[var(--sk-strong)]"
                    : "border-transparent text-[var(--sk-muted)] hover:text-[var(--sk-strong)]",
                )}
              >
                {data.id !== "all" && <data.icon size={14} />}
                {data.label}
                {unread > 0 &&
                  (data.id === "all" ? (
                    <span className="sk-badge">{unread}</span>
                  ) : (
                    <span className="font-normal">{unread}</span>
                  ))}
              </button>
            );
          })}
        </nav>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!shown ? (
          <Skeleton />
        ) : !shown.length ? (
          <Empty icon={Bell} title={unreadOnly ? "You're all caught up" : "Nothing here yet"}>
            Mentions, reactions to your messages and thread replies show up here.
          </Empty>
        ) : (
          <ul className={layout === "cards" ? "space-y-2 p-3" : ""}>
            {shown.map((it, i) => {
              const chanByIdItem = chanById(it.channel);
              const label = where(chanByIdItem, it.channel);
              const tts = it.thread_ts || it.message?.ts || it.at;
              const props = {
                it,
                label,
                me,
                selected: selected?.channel === it.channel && selected.ts === tts,
                onOpen: () => onOpen(it.channel, tts),
                onChat: it.message ? () => onChat(label, it.channel, it.message!) : undefined,
              };
              const day = fmtDay(it.at),
                prevDay = i > 0 ? fmtDay(shown[i - 1].at) : "Today";
              return (
                <li key={it.key}>
                  {layout === "list" && day !== prevDay && (
                    <div
                      className={
                        "px-4 pb-2 pt-5 text-[0.8125rem] font-bold " + "text-[var(--sk-text2)]"
                      }
                    >
                      {day}
                    </div>
                  )}
                  {layout === "cards" ? (
                    <ActivityCard {...props} />
                  ) : (
                    <ActivityRow {...props} chan={chanByIdItem} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
