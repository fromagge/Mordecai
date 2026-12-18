import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  FileText,
  MessageSquare,
  MessageSquareText,
  RefreshCw,
} from "lucide-react";
import { api } from "@/api/client";
import { cn } from "@/lib/util";
import { type SlackChannel, type SlackMessage, type HistoryPage } from "@/types/slackConversation";
import { type LinkAction, MessageRow } from "./MessageRow";
import { historyCache, mergeMessages, usePresence } from "./slackCaches";
import { ChannelIcon, PresenceDot } from "./Avatars";
import { mpimName, where } from "./conversationNames";
import { ConversationIntro } from "./ConversationIntro";
import { MessageList } from "./MessageList";
import { Skeleton } from "./PaneParts";
import { fmtWhen } from "./slackFormat";
import { Composer } from "./SlackComposer";
import { useOutbox } from "./slackOutbox";
import { Empty } from "@/components/ui/layout";

type Tab = "messages" | "threads" | "files";
export function Conversation({
  nodeId,
  channel,
  refresh,
  onBack,
  onThread,
  onChat,
  onLink,
  onSend,
  openThread,
}: {
  openThread?: string;
  nodeId: string;
  channel: SlackChannel;
  refresh: number;
  onBack?: () => void;
  onThread: (slackMessage: SlackMessage) => void;
  onChat: (slackMessage: SlackMessage) => void;
  onLink: (slackMessage: SlackMessage, kind: LinkAction) => void;
  onSend: (text: string) => Promise<void>;
}) {
  const cacheKey = `${nodeId}:${channel.id}`;
  const presence = usePresence(nodeId, channel.kind === "im" && channel.user ? [channel.user] : []);
  const [messages, setMessagesState] = useState<SlackMessage[] | null>(
    () => historyCache.get(cacheKey) ?? null,
  );
  const setMessages = useCallback(
    (callback: (ms: SlackMessage[] | null) => SlackMessage[] | null) =>
      setMessagesState((ms) => {
        const next = callback(ms);
        if (next) historyCache.set(cacheKey, next.slice(-300));
        return next;
      }),
    [cacheKey],
  );
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [away, setAway] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const [tab, setTab] = useState<Tab>("messages");
  const scroller = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const again = useRef(false);
  const live = useRef(true);
  const shown = useRef(channel.id);
  shown.current = channel.id;
  const initial = useRef(true);
  const scroll = useRef<{ top: number; height: number } | "bottom" | "initial" | null>(
    historyCache.has(cacheKey) ? "initial" : null,
  );
  const seen = useRef(0);
  const failedOlder = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const load = useCallback(
    async (fresh = false) => {
      // A refresh asked for mid-fetch (two sends landing close together) runs once this one ends,
      // so the later message isn't left spinning until the next poll.
      if (inFlight.current) {
        if (fresh) again.current = true;
        return;
      }
      inFlight.current = true;
      failedOlder.current = false;
      setBusy(true);
      setError("");
      try {
        const id = channel.id;
        const rpcItem = await api.rpc<HistoryPage>(
          nodeId,
          "slack.history",
          { channel: id, limit: 80 },
          {
            fresh,
            // The hub's copy was out of date: merge in the refreshed messages when they arrive.
            onUpdate: (historyPage) => {
              if (live.current && shown.current === id)
                setMessages((ms) => mergeMessages(ms ?? [], historyPage.messages));
            },
          },
        );
        if (!live.current) return;
        const el = scroller.current;
        const atBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        scroll.current = initial.current ? "initial" : atBottom ? "bottom" : null;
        if (initial.current) setPage(rpcItem);
        const added = rpcItem.messages.filter(
          (message) => Number(message.ts) > seen.current,
        ).length;
        if (!initial.current && !atBottom) setNewCount((count) => count + added);
        seen.current = Math.max(
          seen.current,
          ...rpcItem.messages.map((message) => Number(message.ts)),
        );
        initial.current = false;
        setMessages((ms) => mergeMessages(ms ?? [], rpcItem.messages));
      } catch (error) {
        if (live.current) setError(error instanceof Error ? error.message : String(error));
      } finally {
        inFlight.current = false;
        if (live.current) setBusy(false);
        if (again.current && live.current) {
          again.current = false;
          void loadRef.current?.(true);
        }
      }
    },
    [nodeId, channel.id],
  );
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    load(refresh > 0);
  }, [load, refresh]);
  useEffect(() => {
    const onDeleted = (event: Event) => {
      const detailItem = (event as CustomEvent<{ channel: string; ts: string }>).detail;
      if (detailItem.channel === channel.id)
        setMessages((ms) => ms?.filter((slackMessage) => slackMessage.ts !== detailItem.ts) ?? ms);
    };
    window.addEventListener("sw:slack-deleted", onDeleted);
    return () => window.removeEventListener("sw:slack-deleted", onDeleted);
  }, [channel.id, setMessages]);
  // Opening an unread conversation marks it read in Slack, like Slack does.
  const marked = useRef("");
  useEffect(() => {
    const latest = messages?.length ? messages[messages.length - 1].ts : "";
    if (
      !latest ||
      !(channel.unread || channel.mentions) ||
      marked.current === latest ||
      document.hidden
    )
      return;
    marked.current = latest;
    api.rpc(nodeId, "slack.mark", { channel: channel.id, ts: latest }).then(
      () =>
        window.dispatchEvent(
          new CustomEvent("sw:slack-read", { detail: { nodeId, channel: channel.id, ts: latest } }),
        ),
      () => {
        marked.current = "";
      },
    );
  }, [messages, nodeId, channel.id, channel.unread, channel.mentions]);
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") load();
    };
    const timer = window.setInterval(tick, 60000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !scroll.current) return;
    const target = scroll.current;
    if (target === "initial") {
      const unread = el.querySelector<HTMLElement>("[data-unread]");
      el.scrollTop = unread
        ? unread.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 48
        : el.scrollHeight;
    } else if (target === "bottom") el.scrollTop = el.scrollHeight;
    else el.scrollTop = target.top + el.scrollHeight - target.height;
    scroll.current = null;
    setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 80);
  }, [messages]);
  // Sending jumps to the bottom so the new message (still sending) is in view, like Slack.
  const sending = useOutbox(channel.id, undefined, messages).length;
  const sent = useRef(sending);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && sending > sent.current) el.scrollTop = el.scrollHeight;
    sent.current = sending;
  }, [sending]);
  // When the pane changes width (thread opens/closes, window resizes) keep the same
  // message at the top of the view, or stay pinned to the bottom, like Slack.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let anchor: { ts: string; top: number } | "bottom" | null = null;
    const capture = () => {
      if (!el.clientHeight) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 8) {
        anchor = "bottom";
        return;
      }
      const box = el.getBoundingClientRect();
      const first = [...el.querySelectorAll<HTMLElement>("[data-message]")].find(
        (element) => element.getBoundingClientRect().bottom > box.top + 1,
      );
      anchor = first
        ? { ts: first.dataset.message!, top: first.getBoundingClientRect().top - box.top }
        : null;
    };
    const ro = new ResizeObserver(() => {
      if (!el.clientHeight) return;
      if (anchor === "bottom") el.scrollTop = el.scrollHeight;
      else if (anchor) {
        const querySelectorItem = el.querySelector<HTMLElement>(`[data-message="${anchor.ts}"]`);
        if (querySelectorItem)
          el.scrollTop +=
            querySelectorItem.getBoundingClientRect().top -
            el.getBoundingClientRect().top -
            anchor.top;
      }
      capture();
    });
    ro.observe(el);
    el.addEventListener("scroll", capture, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", capture);
    };
  }, []);
  const older = async () => {
    if (!page || (!page.next_cursor && !page.has_more) || inFlight.current || !messages?.length)
      return;
    inFlight.current = true;
    failedOlder.current = true;
    setBusy(true);
    setError("");
    try {
      const rpcItem = await api.rpc<HistoryPage>(nodeId, "slack.history", {
        channel: channel.id,
        limit: 80,
        ...(page.next_cursor ? { cursor: page.next_cursor } : { latest: messages[0].ts }),
      });
      if (!live.current) return;
      const el = scroller.current;
      if (el) scroll.current = { top: el.scrollTop, height: el.scrollHeight };
      setPage(rpcItem);
      setMessages((ms) => mergeMessages(rpcItem.messages, ms ?? []));
    } catch (error) {
      if (live.current) setError(error instanceof Error ? error.message : String(error));
    } finally {
      inFlight.current = false;
      if (live.current) setBusy(false);
    }
  };
  const threads = (messages ?? []).filter((slackMessage) => slackMessage.reply_count).reverse();
  const files = (messages ?? [])
    .flatMap((slackMessage) =>
      (slackMessage.files ?? []).map((slackFileData) => ({ f: slackFileData, m: slackMessage })),
    )
    .reverse();
  const jump = () => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    setNewCount(0);
    setAway(false);
  };
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-[var(--sk-line)]">
        <div className="flex min-h-[3.0625rem] items-center gap-2 px-5 max-md:px-2">
          {onBack && (
            <button
              className="sk-icon-btn max-md:min-h-11 max-md:min-w-11"
              aria-label="Back to conversations"
              title="Back"
              onClick={onBack}
            >
              <ArrowLeft size={16} />
            </button>
          )}
          <h1
            className={
              "flex min-w-0 shrink-0 items-center gap-1.5 text-[1.125rem] font-black leading-6 " +
              "text-[var(--sk-text)]"
            }
          >
            <span aria-hidden="true" className="relative flex">
              <ChannelIcon
                slackChannel={channel}
                className={channel.kind === "im" ? "!h-6 !w-6 !rounded-[6px]" : "h-[18px] w-[18px]"}
              />
              {channel.kind === "im" && channel.user && (
                <PresenceDot state={presence[channel.user]} />
              )}
            </span>
            <span className="truncate">{mpimName(channel)}</span>
          </h1>
          {channel.topic && (
            <span
              className={
                "min-w-0 flex-1 truncate pl-1.5 text-[0.8125rem] text-[var(--sk-muted)] " +
                "max-md:hidden"
              }
              title={channel.topic}
            >
              {channel.topic}
            </span>
          )}
          <span className="flex-1" />
          <button
            aria-label="Refresh conversation"
            title="Refresh"
            className="sk-icon-btn"
            disabled={busy}
            onClick={() => load(true)}
          >
            <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
          </button>
        </div>
        <nav
          role="tablist"
          aria-label="Channel tabs"
          className="-mb-px flex gap-0.5 px-4 max-md:px-2"
        >
          {(
            [
              ["messages", MessageSquare, "Messages", 0],
              ["threads", MessageSquareText, "Threads", threads.length],
              ["files", FileText, "Files", files.length],
            ] as const
          ).map(([id, Icon, label, count]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "flex h-[2.375rem] items-center gap-1.5 border-b-2 px-2.5 text-[0.8125rem] " +
                  "font-bold transition-colors",
                tab === id
                  ? "border-[var(--sk-strong)] text-[var(--sk-strong)]"
                  : "border-transparent text-[var(--sk-text2)] hover:text-[var(--sk-strong)]",
              )}
            >
              <Icon size={15} />
              {label}
              {count > 0 && <span className="font-normal text-[var(--sk-muted)]">{count}</span>}
            </button>
          ))}
        </nav>
      </header>
      {error && (
        <div
          role="alert"
          className={
            "flex items-center gap-2 border-b border-red-500/20 px-5 py-2 text-xs " + "text-red-300"
          }
        >
          {error}
          <button
            className="btn btn-sm"
            onClick={() => (failedOlder.current ? older() : load(true))}
          >
            Retry
          </button>
        </div>
      )}
      <div className={cn("relative flex min-h-0 flex-1 flex-col", tab !== "messages" && "hidden")}>
        <div
          ref={scroller}
          aria-label="Channel messages"
          className={
            "relative min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2 " +
            "[overflow-anchor:none]"
          }
          onScroll={(event) => {
            const el = event.currentTarget;
            const isAway = el.scrollHeight - el.scrollTop - el.clientHeight > 80;
            setAway(isAway);
            if (!isAway) setNewCount(0);
            if (el.scrollTop < 40 && !error) older();
          }}
        >
          {messages ? (
            <>
              {(page?.next_cursor || page?.has_more) && (
                <div className="flex justify-center py-2">
                  <button className="btn btn-sm max-md:min-h-11" disabled={busy} onClick={older}>
                    {busy ? "Loading…" : "Load older messages"}
                  </button>
                </div>
              )}
              {!page?.next_cursor && !page?.has_more && messages.length > 0 && (
                <ConversationIntro channel={channel} />
              )}
              {!messages.length && (
                <Empty icon={MessageSquare} title="A fresh conversation">
                  Send the first message to get things started.
                </Empty>
              )}
              <MessageList
                messages={messages}
                outboxFor={{ channel: channel.id }}
                lastRead={channel.last_read}
                openThread={openThread}
                onThread={onThread}
                onChat={onChat}
                onLink={onLink}
              />
            </>
          ) : (
            !error && <Skeleton />
          )}
        </div>
        {away && (
          <div className="pointer-events-none absolute inset-x-0 top-11 z-20 flex justify-center">
            <button
              className={
                "pointer-events-auto inline-flex h-7 items-center gap-1.5 rounded-full " +
                "bg-[#1d9bd1] px-3 text-xs font-bold text-white shadow-pop hover:brightness-110"
              }
              onClick={jump}
            >
              <ArrowDown size={13} />
              {newCount
                ? `${newCount} new ${newCount === 1 ? "message" : "messages"}`
                : "Jump to latest"}
            </button>
          </div>
        )}
      </div>
      {tab === "threads" && (
        <div className="min-h-0 flex-1 overflow-y-auto py-2">
          {!threads.length ? (
            <Empty icon={MessageSquareText} title="No threads yet">
              Threads started in the loaded history of {where(channel)} show up here.
            </Empty>
          ) : (
            threads.map((thread) => (
              <div key={thread.ts} className="border-b border-[var(--sk-line)] py-1">
                <MessageRow
                  slackMessage={thread}
                  compact={false}
                  onThread={() => onThread(thread)}
                  onChat={() => onChat(thread)}
                  onLink={(kind) => onLink(thread, kind)}
                />
              </div>
            ))
          )}
        </div>
      )}
      {tab === "files" && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!files.length ? (
            <Empty icon={FileText} title="No files yet">
              Files shared in the loaded history of {where(channel)} show up here.
            </Empty>
          ) : (
            <ul className="divide-y divide-[var(--sk-line)]">
              {files.map(({ f: slackFileData, m: slackMessage }, i) => (
                <li key={`${slackMessage.ts}:${i}`}>
                  <a
                    href={slackFileData.permalink}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-3 px-5 py-2.5 hover:bg-[var(--sk-hover)]"
                  >
                    <span
                      className={
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-md " +
                        "bg-[#1d9bd1] text-white"
                      }
                    >
                      <FileText size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-[var(--sk-strong)]">
                        {slackFileData.name}
                      </span>
                      <span className="block text-3xs text-[var(--sk-muted)]">
                        {slackMessage.user_name} · {fmtWhen(slackMessage.ts)}
                        {slackFileData.size ? ` · ${Math.ceil(slackFileData.size / 1024)} KB` : ""}
                      </span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {tab === "messages" && (
        <Composer
          placeholder={`Message ${where(channel)}`}
          nodeId={nodeId}
          noRoomMentions={channel.kind === "im"}
          draftKey={`slack.${cacheKey}`}
          onSend={onSend}
        />
      )}
    </div>
  );
}
